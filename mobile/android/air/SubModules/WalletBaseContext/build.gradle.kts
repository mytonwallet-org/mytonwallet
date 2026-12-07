plugins {
    id("io.mywallet.android.library")
}

// `-Pe2eHooks=true` keeps the test hooks in a minified build for release-like E2E runs
val isE2eHooksBuild = providers.gradleProperty("e2eHooks").map(String::toBoolean).getOrElse(false)

android {
    namespace = "io.mywallet.app_air.walletbasecontext"

    buildFeatures {
        buildConfig = true
    }

    buildTypes {
        debug {
            buildConfigField("Boolean", "DEBUG_MODE", "true")
        }
        release {
            buildConfigField("Boolean", "DEBUG_MODE", isE2eHooksBuild.toString())
        }
    }
}

val airSubModulePath = project.property("airSubModulePath")

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.appcompat)
    implementation(libs.material)
    implementation(libs.firebase.crashlytics)
    implementation(libs.fresco)
    implementation(project("$airSubModulePath:Icons"))
}
