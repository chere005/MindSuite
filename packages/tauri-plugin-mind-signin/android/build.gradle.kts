import org.jetbrains.kotlin.gradle.dsl.JvmTarget

// The Android half of tauri-plugin-mind-signin. tauri-build links this module into the shell's generated Gradle project;
// ./.tauri/tauri-api is copied in by tauri-plugin's build (ignored).
plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.seancheren.mindsignin"
    compileSdk = 36

    defaultConfig {
        minSdk = 24
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_1_8
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.9.0")
    implementation("androidx.appcompat:appcompat:1.6.0")
    // Custom Tabs. Fetched from Google Maven on a first build, like the rest of the generated project's dependencies.
    implementation("androidx.browser:browser:1.6.0")
    implementation(project(":tauri-android"))
}
