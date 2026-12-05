plugins {
    id("io.mywallet.android.library")
}

android {
    namespace = "io.mywallet.app_air.blur3"
}

val airSubModulePath = project.property("airSubModulePath")

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(project("$airSubModulePath:WalletBaseContext"))
    implementation(project("$airSubModulePath:WalletContext"))
    implementation(project("$airSubModulePath:vkryl:core"))
}
