plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val ciVersionCode = (System.getenv("VERSION_CODE") ?: "1").toInt()

android {
    namespace = "com.stmobile.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.stmobile.app"
        minSdk = 26
        targetSdk = 34
        versionCode = ciVersionCode
        versionName = "1.19.0-m$ciVersionCode"
        ndk { abiFilters += listOf(System.getenv("ABI") ?: "arm64-v8a") }
    }

    signingConfigs {
        create("shared") {
            // A fixed key committed to this private repo so every CI build can
            // install as an update over the previous one.
            storeFile = file("signing.keystore")
            storePassword = "stmobile"
            keyAlias = "stmobile"
            keyPassword = "stmobile"
        }
    }

    buildTypes {
        getByName("release") {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("shared")
        }
        getByName("debug") {
            signingConfig = signingConfigs.getByName("shared")
        }
    }

    packaging {
        // Node is shipped as libnode.so; it must be extracted to disk to be executable.
        jniLibs.useLegacyPackaging = true
    }

    androidResources {
        noCompress += listOf("zip")
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures { buildConfig = true }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.webkit:webkit:1.12.1")
}
