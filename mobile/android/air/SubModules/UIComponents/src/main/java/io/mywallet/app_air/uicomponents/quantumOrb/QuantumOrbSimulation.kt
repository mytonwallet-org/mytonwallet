package io.mywallet.app_air.uicomponents.quantumOrb

import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sign
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.random.Random

enum class QuantumOrbStage { BEFORE, SENDING, READY, FAILED }

/** Uniform values of one frame, filled by [QuantumOrbSimulation.advance]. */
internal class QuantumOrbFrame {
    var time = 0f
    var ready = 0f
    var fail = 0f
    var busy = 0f
    var dark = 0f
    var burst = IDLE
    var failBurst = IDLE
    var flash = IDLE
    var tapAge = IDLE
    var boil = 0f
    var boom = IDLE
    var life = 1f
    var seed = 0f
    var grab = 0f
    var squeeze = 0f
    var breath = 0f
    var field = 0f
    var magnetOn = 0f
    var glowOn = 1f
    var ringFade = 1f
    var trailDecay = 0f
    var trailFloor = 0f
    val magnet = FloatArray(2)
    val offset = FloatArray(2)
    val tap = FloatArray(2)
    val deformation = FloatArray(2)
    val velocity = FloatArray(2)
    val boomCenter = FloatArray(2)
    val rotationColumns = FloatArray(9)
    val palette = FloatArray(PALETTE_NAMES.size * 3)
    val pulses = FloatArray(9)
    val ringOffsets = FloatArray(RING_COUNT * 2)
    val ringE1 = FloatArray(RING_COUNT * 3)
    val ringE2 = FloatArray(RING_COUNT * 3)
    val ringNormals = FloatArray(RING_COUNT * 3)
    val ringA = FloatArray(RING_COUNT * 4)
    val ringB = FloatArray(RING_COUNT * 4)
    val ringElectrons = FloatArray(RING_COUNT * 4)

    companion object {
        const val RING_COUNT = 3
        val PALETTE_NAMES = arrayOf("uC1", "uC2", "uInA", "uInB", "uRim")
    }
}

/**
 * Positions are in scene units with the origin at the orb centre and Y down.
 * [onMove] gets the shift of the sphere from its resting place on each frame,
 * on the thread that calls [advance], under the lock.
 */
internal class QuantumOrbSimulation(private val onMove: (x: Float, y: Float) -> Unit) {
    private class Ring(
        val radius: Float,
        val base: Float,
        val inclination: Float,
        val phase: Float,
        val speed: Float,
        val waves: Float,
        val tilt: Float,
        val follow: Float,
        val stiffness: Float,
        val damping: Float
    ) {
        var x = 0f
        var y = 0f
        var vx = 0f
        var vy = 0f
    }

    private val rings = arrayOf(
        Ring(104f, -0.46f, 1.20f, 0.0f, 0.9f, 6f, 1f, 0.75f, 35f, 7.1f),
        Ring(112f, 0.44f, 1.26f, 2.1f, -0.7f, 8f, -1f, 0.65f, 50f, 8.5f),
        Ring(84f, 0.05f, 1.33f, 4.4f, 1.25f, 5f, 1f, 0.9f, 80f, 10.7f)
    )

    private var stage = QuantumOrbStage.BEFORE
    private var previousStage = QuantumOrbStage.BEFORE
    private var isDark = false

    private var pointerX = 0f
    private var pointerY = 0f
    private var isPointerOn = false

    private var isPressed = false
    private var isPressOnBlob = false
    private var pressX = 0f
    private var pressY = 0f
    private var pressLastX = 0f
    private var pressLastY = 0f
    private var pressLastAt = 0L
    private var pressAt = 0L

    private var blobX = 0f
    private var blobY = 0f
    private var blobVx = 0f
    private var blobVy = 0f
    private var isDragging = false
    private var grabX = 0f
    private var grabY = 0f
    private var targetX = 0f
    private var targetY = 0f
    private var lagX = 0f
    private var lagY = 0f
    private var lagVx = 0f
    private var lagVy = 0f

    private var tapX = 0f
    private var tapY = -999f
    private var tapAge = IDLE
    private val tapTimes = ArrayDeque<Long>()

    // Row-major rotation of the sphere and its orbits, with the angular velocity left by a drag
    private val rotation = floatArrayOf(1f, 0f, 0f, 0f, 1f, 0f, 0f, 0f, 1f)
    private val rotationScratch = FloatArray(9)
    private var spinY = 0f
    private var spinX = 0f

    private var breath = 0f
    private var breathV = 0f
    private var flash = IDLE
    private var excite = IDLE
    private var overload = IDLE
    private var seed = 0.37f

    private var time = 2f
    private var ready = -1f
    private var failed = 0f
    private var busy = 0f
    private var dark = 0f
    private var burst = IDLE
    private var failBurst = IDLE
    private var wasReady = false
    private var wasFailed = false
    private var magnetX = 0f
    private var magnetY = -200f
    private var magnetOn = 0f
    private var field = FIELD_BEFORE
    private var fieldV = 0f
    private var grab = 0f
    private var squeeze = 0f
    private var excitement = 0f
    private var orbitTime = 0f
    private var edgeHold = 0f
    private var boomX = 0f
    private var boomY = 0f

    private var boil = 0f
    private var boom = IDLE
    private var life = 1f
    private var ringScale = 1f
    private var ringFade = 1f

    @Synchronized
    fun setStage(value: QuantumOrbStage) {
        stage = value
    }

    @Synchronized
    fun setDark(value: Boolean) {
        isDark = value
    }

    @Synchronized
    fun isOnSphere(x: Float, y: Float): Boolean = hypot(x - blobX, y - blobY) < DRAG_HIT_RADIUS

    /** Whether the press landed on the sphere, which makes the gesture a grab. */
    @Synchronized
    fun pointerDown(x: Float, y: Float, timeMs: Long): Boolean {
        movePointer(x, y)
        if (overload < OVERLOAD_ACTIVE) return false
        isPressed = true
        isPressOnBlob = hypot(x - blobX, y - blobY) < DRAG_HIT_RADIUS
        pressX = x
        pressY = y
        pressLastX = x
        pressLastY = y
        pressLastAt = timeMs
        pressAt = timeMs
        return isPressOnBlob
    }

    @Synchronized
    fun pointerMove(x: Float, y: Float, timeMs: Long, canRotate: Boolean) {
        movePointer(x, y)
        if (!isPressed) return
        if (isPressOnBlob) {
            if (!isDragging && hypot(x - pressX, y - pressY) > DRAG_START) {
                isDragging = true
                grabX = x - blobX
                grabY = y - blobY
                targetX = blobX
                targetY = blobY
            }
            if (isDragging) {
                targetX = x - grabX
                targetY = y - grabY
            }
            return
        }
        if (canRotate) {
            val elapsed = max(0.008f, (timeMs - pressLastAt) / 1000f)
            val aroundY = (x - pressLastX) * ROTATE_PER_UNIT
            val aroundX = (y - pressLastY) * ROTATE_PER_UNIT
            rotate(aroundY, aroundX)
            val speedY = (aroundY / elapsed).coerceIn(-ROTATE_MAX_SPEED, ROTATE_MAX_SPEED)
            val speedX = (aroundX / elapsed).coerceIn(-ROTATE_MAX_SPEED, ROTATE_MAX_SPEED)
            spinY += (speedY - spinY) * 0.5f
            spinX += (speedX - spinX) * 0.5f
        }
        pressLastX = x
        pressLastY = y
        pressLastAt = timeMs
    }

    @Synchronized
    fun pointerUp(x: Float, y: Float, timeMs: Long) {
        isPointerOn = false
        if (!isPressed) return
        val moved = hypot(x - pressX, y - pressY)
        val isQuick = timeMs - pressAt < TAP_MAX_MS
        val wasOnBlob = isPressOnBlob
        val wasDragging = isDragging
        endPress()
        if (wasDragging) {
            if (hypot(blobX, blobY) > 12f) flash = 0f
            val speed = hypot(blobVx, blobVy)
            if (speed > DRAG_MAX_SPEED) {
                blobVx *= DRAG_MAX_SPEED / speed
                blobVy *= DRAG_MAX_SPEED / speed
            }
            return
        }
        if (moved >= TAP_MAX_MOVE || !isQuick) return
        tapX = x
        tapY = y
        tapAge = 0f
        if (wasOnBlob) {
            flash = 0f
            excite = 0f
            tapTimes.addLast(timeMs)
            while (tapTimes.isNotEmpty() && timeMs - tapTimes.first() > OVERLOAD_WINDOW_MS) {
                tapTimes.removeFirst()
            }
            if (tapTimes.size >= OVERLOAD_TAPS && overload >= OVERLOAD_ACTIVE) {
                overload = 0f
                tapTimes.clear()
                seed = Random.nextFloat()
            }
        } else {
            val dx = x - blobX
            val dy = y - blobY
            val distance = max(1f, hypot(dx, dy))
            val kick = TAP_KICK / (1 + distance / TAP_KICK_FALLOFF)
            blobVx += dx / distance * kick
            blobVy += dy / distance * kick
        }
    }

    @Synchronized
    fun pointerCancel() {
        isPointerOn = false
        endPress()
    }

    /** A still scene keeps its pose and only follows the stage and the theme. */
    @Synchronized
    fun advance(elapsed: Float, isStill: Boolean, frame: QuantumOrbFrame) {
        val dt = elapsed.coerceIn(0f, 0.1f)
        updateTransitions(dt, isStill)
        stepSprings(dt, isStill)
        updatePointerEffects(dt, isStill)
        updateOverload(dt, isStill)
        orbitTime += dt * (EXCITE_SPEED_UP * excitement + 6 * boil)
        if (!isStill) time += dt * (1 + 1.8f * busy + 1.6f * grab + 4 * boil)
        computeRings(frame)
        computePulses(frame)
        fill(frame, isStill)
        onMove(blobX, blobY)
    }

    private fun movePointer(x: Float, y: Float) {
        pointerX = x
        pointerY = y
        isPointerOn = true
    }

    private fun endPress() {
        isDragging = false
        isPressed = false
    }

    // Turns the scene around the vertical axis, then around the horizontal one
    private fun rotate(aroundY: Float, aroundX: Float) {
        val cy = cos(aroundY)
        val sy = sin(aroundY)
        val cx = cos(aroundX)
        val sx = sin(aroundX)
        val turn = rotationScratch
        turn[0] = cy
        turn[1] = 0f
        turn[2] = sy
        turn[3] = -sx * sy
        turn[4] = cx
        turn[5] = sx * cy
        turn[6] = -cx * sy
        turn[7] = -sx
        turn[8] = cx * cy
        val r = rotation
        val m0 = r[0]
        val m1 = r[1]
        val m2 = r[2]
        val m3 = r[3]
        val m4 = r[4]
        val m5 = r[5]
        val m6 = r[6]
        val m7 = r[7]
        val m8 = r[8]
        for (i in 0 until 3) {
            val a = turn[i * 3]
            val b = turn[i * 3 + 1]
            val c = turn[i * 3 + 2]
            r[i * 3] = a * m0 + b * m3 + c * m6
            r[i * 3 + 1] = a * m1 + b * m4 + c * m7
            r[i * 3 + 2] = a * m2 + b * m5 + c * m8
        }
        // Re-orthonormalized so rounding errors do not pile up over a long spin
        var length = norm(r[0], r[1], r[2])
        r[0] /= length
        r[1] /= length
        r[2] /= length
        val dot = r[3] * r[0] + r[4] * r[1] + r[5] * r[2]
        r[3] -= dot * r[0]
        r[4] -= dot * r[1]
        r[5] -= dot * r[2]
        length = norm(r[3], r[4], r[5])
        r[3] /= length
        r[4] /= length
        r[5] /= length
        r[6] = r[1] * r[5] - r[2] * r[4]
        r[7] = r[2] * r[3] - r[0] * r[5]
        r[8] = r[0] * r[4] - r[1] * r[3]
    }

    private fun updateTransitions(dt: Float, isStill: Boolean) {
        if (stage != previousStage) {
            previousStage = stage
            // Wrapped where the palette changes anyway, so shader time keeps float precision
            if (time > TIME_WRAP) time -= TIME_WRAP
        }
        val readyTarget = if (stage == QuantumOrbStage.READY) 1f else 0f
        val failedTarget = if (stage == QuantumOrbStage.FAILED) 1f else 0f
        val busyTarget = if (stage == QuantumOrbStage.SENDING) 1f else 0f
        val darkTarget = if (isDark) 1f else 0f
        if (ready < 0 || isStill) {
            ready = readyTarget
            failed = failedTarget
            busy = busyTarget
            wasReady = readyTarget == 1f
            dark = darkTarget
        }
        if (readyTarget == 1f && !wasReady) {
            burst = 0f
            breathV += 3f
        }
        if (failedTarget == 1f && !wasFailed) failBurst = 0f
        wasReady = readyTarget == 1f
        wasFailed = failedTarget == 1f
        ready += (readyTarget - ready) * ease(dt, 2.4f)
        failed += (failedTarget - failed) * ease(dt, 3f)
        busy += (busyTarget - busy) * ease(dt, 3f)
        dark += (darkTarget - dark) * ease(dt, 6f)
        burst += dt
        failBurst += dt
        tapAge += dt
        flash += dt
        excite += dt
    }

    private fun resetSprings(restingField: Float) {
        blobX = 0f
        blobY = 0f
        blobVx = 0f
        blobVy = 0f
        lagX = 0f
        lagY = 0f
        lagVx = 0f
        lagVy = 0f
        for (ring in rings) {
            ring.x = 0f
            ring.y = 0f
            ring.vx = 0f
            ring.vy = 0f
        }
        breath = 0f
        breathV = 0f
        field = restingField
        fieldV = 0f
    }

    // Semi-implicit Euler in small substeps keeps the stiff drag spring stable on a slow frame
    private fun stepSprings(dt: Float, isStill: Boolean) {
        val restingField = when (stage) {
            QuantumOrbStage.SENDING -> FIELD_SENDING
            QuantumOrbStage.BEFORE -> FIELD_BEFORE
            else -> 0f
        }
        if (isStill) {
            resetSprings(restingField)
            return
        }
        val steps = max(1, ceil(dt / SPRING_SUBSTEP).toInt())
        val h = dt / steps
        // Follows the finger up to the soft limit, then leans against it
        var goalX = targetX
        var goalY = targetY
        val reach = hypot(goalX, goalY)
        if (reach > DRAG_SOFT_FROM) {
            val past = 1 - exp(-(reach - DRAG_SOFT_FROM) / DRAG_SOFT_RANGE)
            val k = (DRAG_SOFT_FROM + DRAG_SOFT_RANGE * past) / reach
            goalX *= k
            goalY *= k
        }
        val dragStiffness = if (isDragging) DRAG_STIFFNESS else 0f
        repeat(steps) {
            val stretch = (blobX * blobX + blobY * blobY) / TETHER_RADIUS_SQUARED
            // Damping grows with stiffness, so the return overshoots alike from any distance
            val tether = if (isDragging) 0f else TETHER * (1 + stretch)
            val damping = if (isDragging) DRAG_DAMPING else DAMPING * sqrt(1 + 3 * stretch)
            blobVx += (-tether * blobX + dragStiffness * (goalX - blobX) - damping * blobVx) * h
            blobVy += (-tether * blobY + dragStiffness * (goalY - blobY) - damping * blobVy) * h
            blobX += blobVx * h
            blobY += blobVy * h
            lagVx += (DEFORM_STIFFNESS * (blobX - lagX) - DEFORM_DAMPING * lagVx) * h
            lagVy += (DEFORM_STIFFNESS * (blobY - lagY) - DEFORM_DAMPING * lagVy) * h
            lagX += lagVx * h
            lagY += lagVy * h
            for (ring in rings) {
                val pullX = ring.stiffness * (ring.follow * blobX - ring.x)
                val pullY = ring.stiffness * (ring.follow * blobY - ring.y)
                ring.vx += (pullX - ring.damping * ring.vx) * h
                ring.vy += (pullY - ring.damping * ring.vy) * h
                ring.x += ring.vx * h
                ring.y += ring.vy * h
            }
            breathV += (-BREATH_STIFFNESS * breath - BREATH_DAMPING * breathV) * h
            breath += breathV * h
            fieldV += (FIELD_STIFFNESS * (restingField - field) - FIELD_DAMPING * fieldV) * h
            field += fieldV * h
        }
        val sum = blobX + blobY + blobVx + blobVy + lagX + lagY + breath + field
        if (sum.isNaN() || sum.isInfinite()) resetSprings(restingField)
    }

    private fun updatePointerEffects(dt: Float, isStill: Boolean) {
        val isOn = isPointerOn && !isStill
        if (isOn) {
            val k = if (magnetOn < 0.02f) 1f else ease(dt, 12f)
            magnetX += (pointerX - magnetX) * k
            magnetY += (pointerY - magnetY) * k
        }
        magnetOn += ((if (isOn) 1f else 0f) - magnetOn) * ease(dt, 5f)
        val offset = hypot(blobX, blobY)
        val grabTarget = if (isDragging && !isStill) 0.5f + 0.5f * min(1f, offset / 90f) else 0f
        grab += (grabTarget - grab) * ease(dt, 6f)
        val isSqueezed = !isStill && isPressed && isPressOnBlob &&
            overload >= OVERLOAD_ACTIVE && offset < SQUEEZE_MAX_OFFSET
        squeeze += ((if (isSqueezed) 1f else 0f) - squeeze) * ease(dt, 5f)
        val isExcited = !isStill && excite < EXCITE_HOLD
        val exciteRate = if (isExcited) 8f else 2.2f
        excitement += ((if (isExcited) 1f else 0f) - excitement) * ease(dt, exciteRate)
        if (isStill) {
            // A scene that stops mid-touch keeps none of the touch
            magnetOn = 0f
            grab = 0f
            squeeze = 0f
            excitement = 0f
            return
        }
        if (isPressed && !isPressOnBlob) {
            val k = exp(-dt * ROTATE_HOLD_FRICTION)
            spinY *= k
            spinX *= k
        } else if (abs(spinY) + abs(spinX) > 0.001f) {
            rotate(spinY * dt, spinX * dt)
            val k = exp(-dt * ROTATE_FRICTION)
            spinY *= k
            spinX *= k
        }
    }

    // Overload runs boil, explosion, rebirth; held at the edge it builds up before starting
    private fun updateOverload(dt: Float, isStill: Boolean) {
        // A still scene shows the whole orb, never a moment of its explosion
        if (isStill) overload = IDLE
        val isHeldAtEdge = !isStill && isDragging && overload >= OVERLOAD_ACTIVE &&
            hypot(blobX, blobY) > OVERLOAD_HOLD_RADIUS
        edgeHold = if (isHeldAtEdge) edgeHold + dt else 0f
        val buildUp = 0.5f * min(1f, edgeHold / OVERLOAD_HOLD_SECONDS).pow(2)
        if (edgeHold > OVERLOAD_HOLD_SECONDS) {
            edgeHold = 0f
            overload = OVERLOAD_HOLD_START
            seed = Random.nextFloat()
        }
        boil = 0f
        boom = IDLE
        life = 1f
        ringScale = 1f
        ringFade = 1f
        if (overload < OVERLOAD_ACTIVE) {
            overload += dt
            if (overload < OVERLOAD_BOIL) {
                boil = smooth(0f, OVERLOAD_BOIL, overload)
            } else {
                boom = overload - OVERLOAD_BOIL
                if (overload - dt < OVERLOAD_BOIL) {
                    boomX = blobX
                    boomY = blobY
                    endPress()
                }
                if (overload < OVERLOAD_REBIRTH) {
                    life = 0f
                    ringScale = 1 + 1.8f * (1 - exp(-boom * 4))
                    ringFade = exp(-boom * 5)
                } else {
                    life = smooth(OVERLOAD_REBIRTH, OVERLOAD_END, overload)
                    ringFade = smooth(OVERLOAD_REBIRTH + 0.4f, OVERLOAD_END, overload)
                }
                if (overload >= OVERLOAD_END) overload = IDLE
            }
        }
        boil = max(boil, buildUp)
    }

    // Mirrors the orbit maths of the fragment shader, so the electron sits exactly on its strand
    private fun computeRings(frame: QuantumOrbFrame) {
        val t = time
        val boost = 1 + 1.2f * grab + 1.5f * boil
        val jitter = min(2f, (1 - ready) * (1 - failed) + 2 * grab + 2.5f * boil)
        val r = rotation
        for (i in rings.indices) {
            val ring = rings[i]
            val radius = ring.radius * (1 + EXCITE_GROW * excitement) * ringScale
            val angle = ring.base + ring.tilt * (0.010f * ring.x).coerceIn(-0.4f, 0.4f) +
                0.22f * sin(t * 0.31f + ring.phase)
            val inclination = ring.inclination + (0.004f * ring.y).coerceIn(-0.15f, 0.05f) +
                0.09f * sin(t * 0.23f + ring.phase * 1.7f)
            val ca = cos(angle)
            val sa = sin(angle)
            val ci = cos(inclination)
            val si = sin(inclination)
            var e1x = r[0] * ca + r[1] * sa
            var e1y = r[3] * ca + r[4] * sa
            val e1z = r[6] * ca + r[7] * sa
            var e2x = r[0] * -sa * ci + r[1] * ca * ci + r[2] * si
            var e2y = r[3] * -sa * ci + r[4] * ca * ci + r[5] * si
            val e2z = r[6] * -sa * ci + r[7] * ca * ci + r[8] * si
            val nx = e1y * e2z - e1z * e2y
            val ny = e1z * e2x - e1x * e2z
            val nz = e1x * e2y - e1y * e2x
            // The electron keeps the true basis, so it crosses an edge-on orbit without a jump
            val t1x = e1x
            val t1y = e1y
            val t2x = e2x
            val t2y = e2y
            var det = e1x * e2y - e1y * e2x
            val waveFade = smooth(WAVE_FLAT_FROM, WAVE_FLAT_TO, abs(det))
            // An edge-on orbit has its projected basis spread apart, so the inverse exists
            val spread = (if (det < 0) -1f else 1f) * max(abs(det), MIN_DETERMINANT) - det
            val l1 = e1x * e1x + e1y * e1y
            val l2 = e2x * e2x + e2y * e2y
            if (l1 > l2) {
                e2x += -e1y * spread / l1
                e2y += e1x * spread / l1
            } else {
                e1x += e2y * spread / l2
                e1y += -e2x * spread / l2
            }
            det += spread
            val gsx = e2y / det
            val gsy = -e2x / det
            val gtx = -e1y / det
            val gty = e1x / det
            val direction = sign(ring.speed)
            val theta = ((t + orbitTime) * ring.speed + ring.phase * 2) % TAU
            val wavePhase = (t * lerp(1.1f, 0.45f, ready) * direction) % TAU
            val sway = 1 + 0.2f * jitter * (2 * noise(t * 1.6f + ring.phase * 3) - 1)
            val amplitude = (3.5f * (1 - ready) + 3.2f * ready) * boost * sway * waveFade
            val amplitudeRange = 6.3f * (1 - ready) * boost * sway * waveFade
            val phase1 = ring.phase * 1.3f + t * 0.4f
            val phase2 = -ring.phase * 2.1f - t * 0.68f
            val ct = cos(theta)
            val st = sin(theta)
            val tangent = hypot(ct * e2x - st * e1x, ct * e2y - st * e1y)
            val swell = 0.5f + 0.25f * sin(2 * theta + phase1) + 0.25f * sin(3 * theta + phase2)
            val limit = min(1.382f / ring.waves, 0.6f * tangent * tangent / abs(det))
            val inPlane = min(amplitude + amplitudeRange * swell, radius * tangent * limit)
            val across = nx * (ct * gtx - st * gsx) + ny * (ct * gty - st * gsy)
            val sensitivity = abs(across) / max(radius, 1f)
            val outOfPlane = min(0.8f * inPlane, 0.8f / (ring.waves * sensitivity + 0.0001f))
            val wave = ring.waves * theta - wavePhase
            val reach = radius + inPlane * sin(wave)
            val lift = outOfPlane * cos(wave)
            frame.ringOffsets[i * 2] = ring.x
            frame.ringOffsets[i * 2 + 1] = ring.y
            frame.ringE1[i * 3] = e1x
            frame.ringE1[i * 3 + 1] = e1y
            frame.ringE1[i * 3 + 2] = e1z
            frame.ringE2[i * 3] = e2x
            frame.ringE2[i * 3 + 1] = e2y
            frame.ringE2[i * 3 + 2] = e2z
            frame.ringNormals[i * 3] = nx
            frame.ringNormals[i * 3 + 1] = ny
            frame.ringNormals[i * 3 + 2] = nz
            frame.ringA[i * 4] = radius
            frame.ringA[i * 4 + 1] = ring.waves
            frame.ringA[i * 4 + 2] = theta
            frame.ringA[i * 4 + 3] = wavePhase
            frame.ringB[i * 4] = amplitude
            frame.ringB[i * 4 + 1] = amplitudeRange
            frame.ringB[i * 4 + 2] = phase1
            frame.ringB[i * 4 + 3] = phase2
            frame.ringElectrons[i * 4] = reach * (ct * t1x + st * t2x) + lift * nx
            frame.ringElectrons[i * 4 + 1] = reach * (ct * t1y + st * t2y) + lift * ny
            frame.ringElectrons[i * 4 + 2] = reach * (ct * e1z + st * e2z) + lift * nz
            frame.ringElectrons[i * 4 + 3] = direction
        }
    }

    // Three slow ring waves over the lattice: front radius, inverse width, strength
    private fun computePulses(frame: QuantumOrbFrame) {
        for (j in 0 until 3) {
            val period = PULSE_PERIODS[j]
            val x = time / period + PULSE_OFFSETS[j]
            val index = floor(x)
            val age = (x - index) * period - 0.3f * period * hash(index + PULSE_SEEDS[j] + 11)
            val strength = 0.3f + 0.7f * hash(index + PULSE_SEEDS[j])
            val speed = 20 + 18 * hash(index * 1.7f + PULSE_SEEDS[j] + 3.1f)
            val width = 12 + 14 * hash(index * 2.3f + PULSE_SEEDS[j] + 7.7f)
            frame.pulses[j * 3] = speed * age
            frame.pulses[j * 3 + 1] = 1 / width
            frame.pulses[j * 3 + 2] = strength *
                (1 - smooth(0.5f * period, 0.7f * period, age)) * smooth(0f, 0.8f, age)
        }
    }

    private fun fill(frame: QuantumOrbFrame, isStill: Boolean) {
        frame.time = time
        frame.ready = ready
        frame.fail = failed
        frame.busy = busy
        frame.dark = dark
        // One-shot effects stay off in a still scene
        frame.burst = if (isStill) IDLE else burst
        frame.failBurst = if (isStill) IDLE else failBurst
        frame.flash = if (isStill) IDLE else flash
        frame.tapAge = if (isStill) IDLE else tapAge
        frame.boil = boil
        frame.boom = boom
        frame.life = life
        frame.seed = seed
        frame.grab = grab
        frame.squeeze = squeeze
        frame.breath = (breath - SQUEEZE_SHRINK * squeeze).coerceIn(-0.3f, 0.4f)
        frame.field = field
        frame.magnetOn = magnetOn
        frame.glowOn = smooth(0f, 0.12f, life)
        frame.ringFade = ringFade
        frame.trailDecay = lerp(0.5f, 0.34f, ready)
        frame.trailFloor = lerp(0.12f, 0.15f, ready)
        frame.magnet[0] = magnetX
        frame.magnet[1] = magnetY
        frame.offset[0] = blobX
        frame.offset[1] = blobY
        frame.tap[0] = tapX
        frame.tap[1] = tapY
        frame.deformation[0] = blobX - lagX
        frame.deformation[1] = blobY - lagY
        frame.velocity[0] = blobVx
        frame.velocity[1] = blobVy
        frame.boomCenter[0] = boomX
        frame.boomCenter[1] = boomY
        for (column in 0 until 3) {
            for (row in 0 until 3) {
                frame.rotationColumns[column * 3 + row] = rotation[row * 3 + column]
            }
        }
        for (i in PALETTE.indices) {
            val colors = PALETTE[i]
            for (channel in 0 until 3) {
                frame.palette[i * 3 + channel] = lerp(
                    lerp(colors[channel], colors[3 + channel], ready),
                    colors[6 + channel],
                    failed
                )
            }
        }
    }

    private companion object {
        const val TAU = 6.2831855f
        const val TIME_WRAP = 7200f
        const val OVERLOAD_ACTIVE = 90f
        const val MIN_DETERMINANT = 0.06f
        const val WAVE_FLAT_FROM = 0.1f
        const val WAVE_FLAT_TO = 0.22f

        const val SPRING_SUBSTEP = 0.006f
        const val TETHER = 220f
        const val TETHER_RADIUS_SQUARED = 25600f
        const val DAMPING = 16f
        const val DRAG_STIFFNESS = 2500f
        const val DRAG_DAMPING = 100f
        const val DEFORM_STIFFNESS = 400f
        const val DEFORM_DAMPING = 34f
        const val BREATH_STIFFNESS = 400f
        const val BREATH_DAMPING = 28f
        const val FIELD_STIFFNESS = 90f
        const val FIELD_DAMPING = 15f
        const val FIELD_BEFORE = 0.10f
        const val FIELD_SENDING = 0.5f

        const val DRAG_HIT_RADIUS = 50f
        const val DRAG_START = 8f
        const val DRAG_SOFT_FROM = 70f
        const val DRAG_SOFT_RANGE = 45f
        const val DRAG_MAX_SPEED = 1500f
        const val TAP_MAX_MOVE = 8f
        const val TAP_MAX_MS = 400L
        const val TAP_KICK = 520f
        const val TAP_KICK_FALLOFF = 160f
        const val SQUEEZE_MAX_OFFSET = 20f
        const val SQUEEZE_SHRINK = 0.12f
        const val EXCITE_HOLD = 1.8f
        const val EXCITE_SPEED_UP = 2.5f
        const val EXCITE_GROW = 0.2f
        const val ROTATE_PER_UNIT = 0.008f
        const val ROTATE_MAX_SPEED = 12f
        const val ROTATE_FRICTION = 2.2f
        const val ROTATE_HOLD_FRICTION = 10f

        const val OVERLOAD_TAPS = 5
        const val OVERLOAD_WINDOW_MS = 2000L
        const val OVERLOAD_BOIL = 1.3f
        const val OVERLOAD_REBIRTH = 1.95f
        const val OVERLOAD_END = 3.9f
        const val OVERLOAD_HOLD_RADIUS = 95f
        const val OVERLOAD_HOLD_SECONDS = 3f
        const val OVERLOAD_HOLD_START = 0.65f

        val PULSE_PERIODS = floatArrayOf(9f, 13.7f, 21.3f)
        val PULSE_OFFSETS = floatArrayOf(0f, 0.37f, 0.71f)
        val PULSE_SEEDS = floatArrayOf(1f, 5f, 9f)

        // Per uniform in the order of `QuantumOrbFrame.PALETTE_NAMES`: before, ready, failed
        val PALETTE = arrayOf(
            floatArrayOf(0.16f, 0.42f, 0.98f, 0.09f, 0.62f, 0.36f, 0.90f, 0.30f, 0.22f),
            floatArrayOf(0.25f, 0.78f, 1.00f, 0.42f, 0.90f, 0.62f, 1.00f, 0.62f, 0.30f),
            floatArrayOf(0.20f, 0.36f, 0.92f, 0.08f, 0.56f, 0.40f, 0.74f, 0.22f, 0.20f),
            floatArrayOf(0.30f, 0.62f, 0.98f, 0.32f, 0.80f, 0.52f, 0.98f, 0.52f, 0.30f),
            floatArrayOf(0.38f, 0.82f, 1.00f, 0.40f, 0.94f, 0.62f, 1.00f, 0.70f, 0.45f)
        )

        fun lerp(a: Float, b: Float, k: Float) = a + (b - a) * k

        fun smooth(a: Float, b: Float, v: Float): Float {
            val u = ((v - a) / (b - a)).coerceIn(0f, 1f)
            return u * u * (3 - 2 * u)
        }

        // Share of the way an exponential smoothing covers in one step
        fun ease(dt: Float, rate: Float) = 1 - exp(-dt * rate)

        fun norm(x: Float, y: Float, z: Float): Float {
            val length = sqrt(x * x + y * y + z * z)
            return if (length == 0f) 1f else length
        }

        fun hash(n: Float): Float {
            val v = sin(n * 127.1) * 43758.5453
            return (v - floor(v)).toFloat()
        }

        fun noise(x: Float): Float {
            val index = floor(x)
            val f = x - index
            return lerp(hash(index), hash(index + 1), f * f * (3 - 2 * f))
        }
    }
}

internal const val IDLE = 99f
