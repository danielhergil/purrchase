plugins {
    alias(libs.plugins.androidApplication)
    alias(libs.plugins.kotlinAndroid)
}

// Pass the server with -PsubsUrl=... -PsubsPk=pk_... and your own -PsubsAppId=<bundle id> (a public key is meant to ship inside an app). Release signing: SUBS_KS_FILE, SUBS_KS_PASS in the environment.
val subsUrl = (findProperty("subsUrl") as String?) ?: ""
val subsPk = (findProperty("subsPk") as String?) ?: ""

android {
    namespace = "subs.sample"
    compileSdk = 36
    defaultConfig {
        applicationId = (findProperty("subsAppId") as String?) ?: "org.example.substest"
        minSdk = 24; targetSdk = 36
        versionCode = (findProperty("subsVersionCode") as String?)?.toInt() ?: 1
        versionName = "1"
        buildConfigField("String", "SUBS_URL", "\"$subsUrl\"")
        buildConfigField("String", "SUBS_PK", "\"$subsPk\"")
    }
    buildFeatures { buildConfig = true }
    signingConfigs {
        System.getenv("SUBS_KS_FILE")?.let { ks ->
            create("release") { storeFile = file(ks); storePassword = System.getenv("SUBS_KS_PASS"); keyAlias = "upload"; keyPassword = System.getenv("SUBS_KS_PASS") }
        }
    }
    buildTypes { release { signingConfigs.findByName("release")?.let { signingConfig = it } } }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_11; targetCompatibility = JavaVersion.VERSION_11 }
}

dependencies {
    // -PsubsFromMaven: use the published artifact (what an integrator gets) instead of the project.
    if (hasProperty("subsFromMaven")) implementation("io.github.danielhergil:purrchase-core:0.1.0") else implementation(project(":purrchase-core"))
    implementation(libs.kotlinx.coroutines.core)
    implementation(libs.ktor.client.core)
    implementation(libs.play.billing)
}

kotlin { compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_11) } }
