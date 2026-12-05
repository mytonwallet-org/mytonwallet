plugins {
    id("io.mywallet.android.library")
}

android {
    namespace = "io.mywallet.app_air.uiagent"
    testOptions.unitTests.isReturnDefaultValues = true
}

val airSubModulePath = project.property("airSubModulePath")

dependencies {
    testImplementation(libs.moshi.core)

    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.appcompat)
    implementation(libs.material)
    implementation(libs.androidx.activity)
    implementation(libs.androidx.exifinterface)
    implementation(libs.androidx.constraintlayout)
    implementation(libs.fresco)
    implementation(libs.lottie)
    implementation(project("$airSubModulePath:UIInAppBrowser"))
    implementation(project("$airSubModulePath:UISend"))
    implementation(project("$airSubModulePath:UIComponents"))
    implementation(project("$airSubModulePath:Blur3"))
    implementation(project("$airSubModulePath:WalletContext"))
    implementation(project("$airSubModulePath:WalletBaseContext"))
    implementation(project("$airSubModulePath:WalletCore"))
    implementation(project("$airSubModulePath:Icons"))
}
