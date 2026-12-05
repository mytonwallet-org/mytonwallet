package io.mywallet.app_air.walletbasecontext.utils

import android.content.Context
import com.facebook.drawee.backends.pipeline.Fresco
import com.facebook.imagepipeline.core.ImagePipelineConfig
import com.facebook.imagepipeline.core.MemoryChunkType
import com.facebook.imagepipeline.decoder.ImageDecoderConfig
import io.mywallet.app_air.walletbasecontext.logger.Logger

object FrescoInitializer {
    fun initialize(context: Context, imageDecoderConfig: ImageDecoderConfig? = null) {
        val applicationContext = context.applicationContext
        // An install without the split APK that holds native libraries, such as a sideloaded base APK, has no
        // Fresco native library, and Fresco would crash loading it on its first image.
        val useNativeCode = isNativeLibraryAvailable()
        val configBuilder = ImagePipelineConfig.newBuilder(applicationContext)
        imageDecoderConfig?.let { configBuilder.setImageDecoderConfig(it) }
        if (!useNativeCode) {
            configBuilder.setMemoryChunkType(MemoryChunkType.BUFFER_MEMORY)
        }
        Fresco.initialize(applicationContext, configBuilder.build(), null, useNativeCode)
    }

    private fun isNativeLibraryAvailable(): Boolean = try {
        System.loadLibrary("imagepipeline")
        true
    } catch (e: UnsatisfiedLinkError) {
        Logger.e(
            Logger.LogTag.AIR_APPLICATION,
            "Fresco native library is unavailable, falling back to Java code: ${e.message}"
        )
        false
    }
}
