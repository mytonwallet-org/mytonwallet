package io.mywallet.app_air.uicomponents.quantumOrb

import android.content.res.AssetManager
import android.graphics.SurfaceTexture
import android.opengl.EGL14
import android.opengl.EGLConfig
import android.opengl.GLES20
import android.os.Handler
import android.os.HandlerThread
import android.util.Log
import android.view.Choreographer
import android.view.Surface
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

/** Owns the render thread and the EGL context drawing one orb into [texture]. */
internal class QuantumOrbRenderer(
    private val assets: AssetManager,
    private val texture: SurfaceTexture,
    private val simulation: QuantumOrbSimulation,
    private val density: Float,
    private val onError: () -> Unit
) {
    private class Program(val id: Int) {
        private val locations = HashMap<String, Int>()

        fun location(name: String): Int =
            locations.getOrPut(name) { GLES20.glGetUniformLocation(id, name) }
    }

    private val thread = HandlerThread("QuantumOrb").apply { start() }
    private val handler = Handler(thread.looper)
    private val frame = QuantumOrbFrame()
    private val frameCallback = Choreographer.FrameCallback { drawFrame(it) }
    private val bandCallback = Runnable { drawStillBand() }
    private var choreographer: Choreographer? = null

    private var display = EGL14.EGL_NO_DISPLAY
    private var eglContext = EGL14.EGL_NO_CONTEXT
    private var eglSurface = EGL14.EGL_NO_SURFACE
    private var eglConfig: EGLConfig? = null
    private var surface: Surface? = null
    private var mainProgram: Program? = null
    private var ambientProgram: Program? = null
    private val glNames = IntArray(1)
    private var quadBuffer = 0
    private var ambientTexture = 0
    private var ambientFramebuffer = 0
    private var ambientWidth = 0
    private var ambientHeight = 0
    private val surfaceSize = IntArray(2)

    private var viewWidth = 0
    private var viewHeight = 0
    private var centerY = 0f
    private var fadeTop = 0f
    private var fadeBottom = 0f
    private var bufferWidth = 0
    private var bufferHeight = 0

    private var isVisible = false
    private var canAnimate = false
    private var hasFailed = false
    private var isFrameScheduled = false
    private var lastFrameAt = 0L
    private var nextBand = 0
    private var contextRestoresLeft = MAX_CONTEXT_RESTORES

    @Volatile private var quality = QuantumOrbQuality()

    /** The device gave the animation up, so the orb is a still picture that takes no touches. */
    val isTooSlow: Boolean get() = quality.isStill

    @Volatile private var isStopped = false

    init {
        handler.post {
            choreographer = Choreographer.getInstance()
        }
    }

    /** Sizes are in view pixels; [centerY] is where the orb centre sits from the top. */
    fun setLayout(width: Int, height: Int, centerY: Float, fadeTop: Float, fadeBottom: Float) {
        handler.post {
            viewWidth = width
            viewHeight = height
            this.centerY = centerY
            this.fadeTop = fadeTop
            this.fadeBottom = fadeBottom
            requestFrame()
        }
    }

    fun setPlayback(isVisible: Boolean, canAnimate: Boolean) {
        handler.post {
            if (this.isVisible == isVisible && this.canAnimate == canAnimate) return@post
            // A device given up as too slow is tried again once that verdict has run out
            val isShown = isVisible && !this.isVisible
            if (isShown && quality.isStill && !QuantumOrbQuality.isDeviceTooSlow) {
                quality = QuantumOrbQuality()
            }
            this.isVisible = isVisible
            this.canAnimate = canAnimate
            lastFrameAt = 0
            quality.restart()
            requestFrame()
        }
    }

    /** Redraws a still scene after its stage or theme changed. */
    fun invalidate() {
        handler.post { requestFrame() }
    }

    fun stop() {
        isStopped = true
        handler.post {
            choreographer?.removeFrameCallback(frameCallback)
            handler.removeCallbacks(bandCallback)
            closeEgl()
            texture.release()
            thread.quitSafely()
        }
    }

    private fun requestFrame() {
        // A new frame replaces a still one that is not finished yet
        handler.removeCallbacks(bandCallback)
        if (isStopped || hasFailed || !isVisible || isFrameScheduled) return
        isFrameScheduled = true
        choreographer?.postFrameCallback(frameCallback)
    }

    private fun initialize() {
        if (isStopped) return
        display = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY)
        check(display != EGL14.EGL_NO_DISPLAY) { "No EGL display" }
        check(EGL14.eglInitialize(display, IntArray(2), 0, IntArray(2), 0)) { "EGL init failed" }
        val configs = arrayOfNulls<EGLConfig>(1)
        val count = IntArray(1)
        val hasConfig = EGL14.eglChooseConfig(
            display,
            intArrayOf(
                EGL14.EGL_RENDERABLE_TYPE, EGL14.EGL_OPENGL_ES2_BIT,
                EGL14.EGL_SURFACE_TYPE, EGL14.EGL_WINDOW_BIT,
                EGL14.EGL_RED_SIZE, 8, EGL14.EGL_GREEN_SIZE, 8, EGL14.EGL_BLUE_SIZE, 8,
                EGL14.EGL_ALPHA_SIZE, 8, EGL14.EGL_NONE
            ),
            0,
            configs,
            0,
            1,
            count,
            0
        )
        val config = configs[0]
        check(hasConfig && count[0] > 0 && config != null) { "No EGL config" }
        eglContext = EGL14.eglCreateContext(
            display,
            config,
            EGL14.EGL_NO_CONTEXT,
            intArrayOf(EGL14.EGL_CONTEXT_CLIENT_VERSION, 2, EGL14.EGL_NONE),
            0
        )
        check(eglContext != EGL14.EGL_NO_CONTEXT) { "No EGL context" }
        eglConfig = config
        surface = Surface(texture)
        createSurface()
        createScene()
    }

    private fun createSurface() {
        eglSurface = EGL14.eglCreateWindowSurface(
            display,
            eglConfig,
            surface,
            intArrayOf(EGL14.EGL_NONE),
            0
        )
        check(eglSurface != EGL14.EGL_NO_SURFACE) { "No EGL surface" }
        check(EGL14.eglMakeCurrent(display, eglSurface, eglSurface, eglContext)) {
            "EGL make current failed"
        }
    }

    // A window surface keeps the size of its buffers, so a new size needs a new surface to hold from the next frame
    private fun recreateSurface() {
        EGL14.eglMakeCurrent(
            display,
            EGL14.EGL_NO_SURFACE,
            EGL14.EGL_NO_SURFACE,
            EGL14.EGL_NO_CONTEXT
        )
        EGL14.eglDestroySurface(display, eglSurface)
        eglSurface = EGL14.EGL_NO_SURFACE
        createSurface()
    }

    private fun createScene() {
        val precision = IntArray(1)
        GLES20.glGetShaderPrecisionFormat(
            GLES20.GL_FRAGMENT_SHADER,
            GLES20.GL_HIGH_FLOAT,
            IntArray(2),
            0,
            precision,
            0
        )
        if (precision[0] == 0) Log.w(TAG, "No highp in fragment shaders, noise will band")
        val common = readShader("common.glsl")
        mainProgram = Program(link(common + readShader("main.frag")))
        ambientProgram = Program(link(common + readShader("ambient.frag")))

        GLES20.glGenBuffers(1, glNames, 0)
        quadBuffer = glNames[0]
        val quad = ByteBuffer.allocateDirect(QUAD.size * 4).order(ByteOrder.nativeOrder())
            .asFloatBuffer().put(QUAD)
        quad.position(0)
        GLES20.glBindBuffer(GLES20.GL_ARRAY_BUFFER, quadBuffer)
        GLES20.glBufferData(GLES20.GL_ARRAY_BUFFER, QUAD.size * 4, quad, GLES20.GL_STATIC_DRAW)
        GLES20.glEnableVertexAttribArray(0)
        GLES20.glVertexAttribPointer(0, 2, GLES20.GL_FLOAT, false, 0, 0)

        GLES20.glGenTextures(1, glNames, 0)
        ambientTexture = glNames[0]
        GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, ambientTexture)
        for (filter in intArrayOf(GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_TEXTURE_MAG_FILTER)) {
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, filter, GLES20.GL_LINEAR)
        }
        for (wrap in intArrayOf(GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_TEXTURE_WRAP_T)) {
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, wrap, GLES20.GL_CLAMP_TO_EDGE)
        }
        GLES20.glGenFramebuffers(1, glNames, 0)
        ambientFramebuffer = glNames[0]
        ambientWidth = 0
        ambientHeight = 0
        GLES20.glDisable(GLES20.GL_BLEND)
        GLES20.glDisable(GLES20.GL_DEPTH_TEST)
    }

    private fun readShader(name: String): String =
        assets.open("quantum_orb/$name").bufferedReader().use { it.readText() }

    private fun link(fragmentSource: String): Int {
        val vertex = compile(GLES20.GL_VERTEX_SHADER, VERTEX_SHADER)
        val fragment = compile(GLES20.GL_FRAGMENT_SHADER, fragmentSource)
        val program = GLES20.glCreateProgram()
        GLES20.glAttachShader(program, vertex)
        GLES20.glAttachShader(program, fragment)
        GLES20.glBindAttribLocation(program, 0, "a")
        GLES20.glLinkProgram(program)
        val status = IntArray(1)
        GLES20.glGetProgramiv(program, GLES20.GL_LINK_STATUS, status, 0)
        check(status[0] != 0) { "Program link failed: ${GLES20.glGetProgramInfoLog(program)}" }
        return program
    }

    private fun compile(type: Int, source: String): Int {
        val shader = GLES20.glCreateShader(type)
        GLES20.glShaderSource(shader, source)
        GLES20.glCompileShader(shader)
        val status = IntArray(1)
        GLES20.glGetShaderiv(shader, GLES20.GL_COMPILE_STATUS, status, 0)
        check(status[0] != 0) { "Shader compile failed: ${GLES20.glGetShaderInfoLog(shader)}" }
        return shader
    }

    private fun drawFrame(frameTimeNanos: Long) {
        isFrameScheduled = false
        if (isStopped || hasFailed || !isVisible || viewWidth <= 0 || viewHeight <= 0) return
        try {
            val elapsed = if (lastFrameAt == 0L) 0f else (frameTimeNanos - lastFrameAt) / 1e9f
            lastFrameAt = frameTimeNanos
            val wasStill = quality.isStill
            if (canAnimate) quality.onFrame(elapsed)
            if (quality.isStill && !wasStill) Log.w(TAG, "Frames are too slow, the orb stays still")
            val isAnimated = canAnimate && !quality.isStill
            updateBufferSize(isAnimated)
            // The surface is made once the size of its buffers is known, so no frame is drawn at another size
            if (eglContext == EGL14.EGL_NO_CONTEXT) initialize()
            simulation.advance(elapsed, !isAnimated, frame)
            if (!prepareScene()) return
            if (isAnimated) {
                GLES20.glDrawArrays(GLES20.GL_TRIANGLES, 0, 3)
                present(true)
            } else {
                nextBand = 0
                handler.post(bandCallback)
            }
        } catch (error: Exception) {
            fail(error)
        }
    }

    // A weak GPU can spend over half a second on a whole frame, and the app's UI waits for it meanwhile.
    // Bands follow each other without a pause, because an idle GPU lowers its clock.
    private fun drawStillBand() {
        if (isStopped || hasFailed || eglSurface == EGL14.EGL_NO_SURFACE) return
        try {
            val top = surfaceSize[1] * nextBand / STILL_BANDS
            nextBand++
            val bottom = surfaceSize[1] * nextBand / STILL_BANDS
            GLES20.glEnable(GLES20.GL_SCISSOR_TEST)
            GLES20.glScissor(0, top, surfaceSize[0], bottom - top)
            GLES20.glDrawArrays(GLES20.GL_TRIANGLES, 0, 3)
            GLES20.glDisable(GLES20.GL_SCISSOR_TEST)
            GLES20.glFinish()
            if (nextBand < STILL_BANDS) handler.post(bandCallback) else present(false)
        } catch (error: Exception) {
            fail(error)
        }
    }

    private fun present(isAnimated: Boolean) {
        if (EGL14.eglSwapBuffers(display, eglSurface)) {
            if (isAnimated) requestFrame()
            return
        }
        val error = EGL14.eglGetError()
        check(error == EGL14.EGL_CONTEXT_LOST && contextRestoresLeft > 0) {
            "EGL swap failed: $error"
        }
        contextRestoresLeft--
        closeEgl()
        lastFrameAt = 0
        requestFrame()
    }

    private fun updateBufferSize(isAnimated: Boolean) {
        val area = viewWidth.toFloat() * viewHeight / (density * density)
        var resolution = min(density, MAX_PIXEL_RATIO)
        if (area * resolution * resolution > MAX_PIXELS) resolution = sqrt(MAX_PIXELS / area)
        // A still orb is one frame, so it is sharp unless the device gave the animation up as too slow
        val share = if (isAnimated || quality.isStill) quality.value else 1f
        val scale = resolution * share / density
        val width = max(1, (viewWidth * scale).roundToInt())
        val height = max(1, (viewHeight * scale).roundToInt())
        val isSameSize = width == bufferWidth && height == bufferHeight
        bufferWidth = width
        bufferHeight = height
        // Set on every frame, because `TextureView` puts its own size back on a resize or a return to the app
        texture.setDefaultBufferSize(width, height)
        if (eglSurface == EGL14.EGL_NO_SURFACE) return
        if (isSameSize) {
            // A still orb has no next frame to take the size on, so a surface of another size is made again
            if (isAnimated) return
            querySurfaceSize()
            if (surfaceSize[0] == width && surfaceSize[1] == height) return
        }
        try {
            recreateSurface()
        } catch (error: IllegalStateException) {
            closeEgl()
        }
    }

    private fun querySurfaceSize() {
        EGL14.eglQuerySurface(display, eglSurface, EGL14.EGL_WIDTH, surfaceSize, 0)
        EGL14.eglQuerySurface(display, eglSurface, EGL14.EGL_HEIGHT, surfaceSize, 1)
    }

    /** Draws everything but the main pass, which is left set up for its draw call. Returns `false` with no scene. */
    private fun prepareScene(): Boolean {
        // The scene is laid out for the buffer the surface really has
        querySurfaceSize()
        val width = max(1, surfaceSize[0])
        val height = max(1, surfaceSize[1])
        val pixelsPerViewPixel = width.toFloat() / viewWidth
        val scale = density * pixelsPerViewPixel
        val centerX = width / 2f
        val orbY = centerY * pixelsPerViewPixel
        val targetAmbientWidth = max(1, (width * AMBIENT_SCALE).roundToInt())
        val targetAmbientHeight = max(1, (height * AMBIENT_SCALE).roundToInt())
        GLES20.glActiveTexture(GLES20.GL_TEXTURE0)
        GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, ambientTexture)
        if (targetAmbientWidth != ambientWidth || targetAmbientHeight != ambientHeight) {
            ambientWidth = targetAmbientWidth
            ambientHeight = targetAmbientHeight
            GLES20.glTexImage2D(
                GLES20.GL_TEXTURE_2D,
                0,
                GLES20.GL_RGBA,
                ambientWidth,
                ambientHeight,
                0,
                GLES20.GL_RGBA,
                GLES20.GL_UNSIGNED_BYTE,
                null
            )
            // Some Adreno drivers keep a framebuffer incomplete if its texture was attached without storage
            GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, ambientFramebuffer)
            GLES20.glFramebufferTexture2D(
                GLES20.GL_FRAMEBUFFER,
                GLES20.GL_COLOR_ATTACHMENT0,
                GLES20.GL_TEXTURE_2D,
                ambientTexture,
                0
            )
        }
        val f = frame

        val ambient = ambientProgram ?: return false
        GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, ambientFramebuffer)
        GLES20.glViewport(0, 0, ambientWidth, ambientHeight)
        GLES20.glUseProgram(ambient.id)
        set2(ambient, "uRes", ambientWidth.toFloat(), ambientHeight.toFloat())
        set2(ambient, "uCenter", centerX * AMBIENT_SCALE, orbY * AMBIENT_SCALE)
        set1(ambient, "uScale", scale * AMBIENT_SCALE)
        set1(ambient, "uT", f.time)
        set2(ambient, "uOff", f.offset)
        set2(ambient, "uBoomP", f.boomCenter)
        set1(ambient, "uBoom", f.boom)
        set1(ambient, "uGlowOn", f.glowOn)
        GLES20.glDrawArrays(GLES20.GL_TRIANGLES, 0, 3)

        val main = mainProgram ?: return false
        GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, 0)
        GLES20.glViewport(0, 0, width, height)
        GLES20.glUseProgram(main.id)
        set2(main, "uRes", width.toFloat(), height.toFloat())
        set2(main, "uCenter", centerX, orbY)
        set1(main, "uScale", scale)
        set1(main, "uT", f.time)
        GLES20.glUniform1i(main.location("uAmb"), 0)
        set1(main, "uReady", f.ready)
        set1(main, "uFail", f.fail)
        set1(main, "uBusy", f.busy)
        set1(main, "uDark", f.dark)
        set1(main, "uBurst", f.burst)
        set1(main, "uFB", f.failBurst)
        set1(main, "uFlash", f.flash)
        set1(main, "uTapT", f.tapAge)
        set1(main, "uBoil", f.boil)
        set1(main, "uBoom", f.boom)
        set1(main, "uLife", f.life)
        set1(main, "uSeed", f.seed)
        set1(main, "uGrab", f.grab)
        set1(main, "uSq", f.squeeze)
        set1(main, "uBreath", f.breath)
        set1(main, "uField", f.field)
        set1(main, "uMagOn", f.magnetOn)
        set1(main, "uRingFade", f.ringFade)
        set2(main, "uMag", f.magnet)
        set2(main, "uOff", f.offset)
        set2(main, "uTapP", f.tap)
        set2(main, "uDef", f.deformation)
        set2(main, "uVel", f.velocity)
        set2(main, "uBoomP", f.boomCenter)
        set2(main, "uTrail", f.trailDecay, f.trailFloor)
        set2(main, "uEdge", fadeTop * pixelsPerViewPixel, fadeBottom * pixelsPerViewPixel)
        GLES20.glUniform3fv(main.location("uR0"), 1, f.rotationColumns, 0)
        GLES20.glUniform3fv(main.location("uR1"), 1, f.rotationColumns, 3)
        GLES20.glUniform3fv(main.location("uR2"), 1, f.rotationColumns, 6)
        for (i in QuantumOrbFrame.PALETTE_NAMES.indices) {
            val name = QuantumOrbFrame.PALETTE_NAMES[i]
            GLES20.glUniform3fv(main.location(name), 1, f.palette, i * 3)
        }
        val rings = QuantumOrbFrame.RING_COUNT
        GLES20.glUniform3fv(main.location("uPulse"), 3, f.pulses, 0)
        GLES20.glUniform2fv(main.location("uRO"), rings, f.ringOffsets, 0)
        GLES20.glUniform3fv(main.location("uRE1"), rings, f.ringE1, 0)
        GLES20.glUniform3fv(main.location("uRE2"), rings, f.ringE2, 0)
        GLES20.glUniform3fv(main.location("uRN3"), rings, f.ringNormals, 0)
        GLES20.glUniform4fv(main.location("uRA"), rings, f.ringA, 0)
        GLES20.glUniform4fv(main.location("uRB"), rings, f.ringB, 0)
        GLES20.glUniform4fv(main.location("uREl"), rings, f.ringElectrons, 0)
        GLES20.glClearColor(0f, 0f, 0f, 0f)
        GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT)
        return true
    }

    private fun set1(program: Program, name: String, value: Float) =
        GLES20.glUniform1f(program.location(name), value)

    private fun set2(program: Program, name: String, x: Float, y: Float) =
        GLES20.glUniform2f(program.location(name), x, y)

    private fun set2(program: Program, name: String, value: FloatArray) =
        GLES20.glUniform2f(program.location(name), value[0], value[1])

    private fun fail(error: Exception) {
        Log.w(TAG, "Unable to render the orb", error)
        hasFailed = true
        choreographer?.removeFrameCallback(frameCallback)
        handler.removeCallbacks(bandCallback)
        closeEgl()
        onError()
    }

    // The context takes its programs, buffers and textures with it
    private fun closeEgl() {
        mainProgram = null
        ambientProgram = null
        if (display != EGL14.EGL_NO_DISPLAY) {
            EGL14.eglMakeCurrent(
                display,
                EGL14.EGL_NO_SURFACE,
                EGL14.EGL_NO_SURFACE,
                EGL14.EGL_NO_CONTEXT
            )
            if (eglSurface != EGL14.EGL_NO_SURFACE) EGL14.eglDestroySurface(display, eglSurface)
            if (eglContext != EGL14.EGL_NO_CONTEXT) EGL14.eglDestroyContext(display, eglContext)
            EGL14.eglReleaseThread()
        }
        eglSurface = EGL14.EGL_NO_SURFACE
        eglContext = EGL14.EGL_NO_CONTEXT
        display = EGL14.EGL_NO_DISPLAY
        surface?.release()
        surface = null
        bufferWidth = 0
        bufferHeight = 0
    }

    private companion object {
        const val TAG = "QuantumOrb"
        const val MAX_CONTEXT_RESTORES = 2
        const val MAX_PIXEL_RATIO = 2f
        const val STILL_BANDS = 64
        const val MAX_PIXELS = 2.4e6f
        const val AMBIENT_SCALE = 0.5f
        const val VERTEX_SHADER =
            "attribute vec2 a; void main(){ gl_Position = vec4(a, 0.0, 1.0); }"
        val QUAD = floatArrayOf(-1f, -1f, 3f, -1f, -1f, 3f)
    }
}
