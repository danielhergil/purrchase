pluginManagement {
    repositories { google(); mavenCentral(); gradlePluginPortal() }
}
dependencyResolutionManagement {
    repositories {
        google(); mavenCentral()
        if (providers.gradleProperty("subsFromMaven").isPresent) mavenLocal() // check the published package: -PsubsFromMaven after publishToMavenLocal
    }
}
rootProject.name = "subs-sdk"
include(":purrchase-core", ":sample")
project(":purrchase-core").projectDir = file("core")
