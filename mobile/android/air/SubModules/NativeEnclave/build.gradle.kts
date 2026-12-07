plugins {
    id("io.mywallet.android.library")
}

android {
    namespace = "io.mywallet.app_air.native_enclave"
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.appcompat)
    implementation(libs.material)
    implementation(libs.androidx.biometric)
}
