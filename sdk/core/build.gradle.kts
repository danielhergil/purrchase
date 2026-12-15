plugins {
    alias(libs.plugins.kotlinMultiplatform)
    alias(libs.plugins.kotlinSerialization)
    alias(libs.plugins.androidLibrary)
    id("com.vanniktech.maven.publish") version "0.37.0"
}

group = "io.github.danielhergil"
version = "0.1.0"

kotlin {
    jvmToolchain(17)
    jvm()
    androidTarget { publishLibraryVariants("release"); compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_11) } } // same as the app that consumes it
    // Apple targets: compiled to klibs on any host; linking a framework needs a Mac.
    // Static framework "PurrchaseCore" per target (tasks linkReleaseFrameworkIosArm64 / ...IosSimulatorArm64, need a Mac).
    // ponytail: no XCFramework wrapper (its Gradle class did not resolve on Windows); docs/ios-mac/README.md joins the two with xcodebuild.
    listOf(iosArm64(), iosSimulatorArm64()).forEach { t -> t.binaries.framework { baseName = "PurrchaseCore"; isStatic = true } }

    sourceSets {
        commonMain.dependencies {
            implementation(libs.kotlinx.coroutines.core)
            implementation(libs.kotlinx.serialization.json)
            implementation(libs.ktor.client.core)
        }
        jvmMain.dependencies { implementation(libs.ktor.client.cio) }
        androidMain.dependencies {
            implementation(libs.ktor.client.okhttp)
            implementation(libs.play.billing)
        }
        iosMain.dependencies { implementation(libs.ktor.client.darwin) }
        commonTest.dependencies {
            implementation(libs.kotlin.test)
            implementation(libs.kotlinx.coroutines.test)
        }
    }
}

android {
    namespace = "purrchase.sdk"
    compileSdk = 35
    defaultConfig { minSdk = 24 }
}

// Artifact names: purrchase-core (+ -jvm, -android, -iosarm64...). The Gradle project is `:purrchase-core` (directory `core`): its name becomes the artifact id.
// Publishing: ./gradlew :purrchase-core:publishToMavenLocal (no keys needed) or publishToMavenCentral (needs the Central Portal token and a GPG key: docs/sdk/publicar-maven.md).
mavenPublishing {
    publishToMavenCentral()
    if (providers.gradleProperty("signingInMemoryKey").isPresent) signAllPublications() // unsigned local builds stay possible
    coordinates("io.github.danielhergil", "purrchase-core", "0.1.0")
    pom {
        name.set("Purrchase SDK"); description.set("Client SDK for the Purrchase subscription backend")
        inceptionYear.set("2026"); url.set("https://github.com/danielhergil/purrchase")
        licenses { license { name.set("Apache-2.0"); url.set("https://www.apache.org/licenses/LICENSE-2.0.txt"); distribution.set("repo") } }
        developers { developer { id.set("danielhergil"); name.set("danielhergil"); url.set("https://github.com/danielhergil") } }
        scm { url.set("https://github.com/danielhergil/purrchase"); connection.set("scm:git:https://github.com/danielhergil/purrchase.git") }
    }
}
