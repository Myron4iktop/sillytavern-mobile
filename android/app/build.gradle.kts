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
        // Only the emulator smoke-test build sets this; phone builds generate a random password per install.
        buildConfigField("String", "TEST_AUTH_PASSWORD", "\"${System.getenv("STM_TEST_AUTH_PASSWORD") ?: ""}\"")
    }

    signingConfigs {
        create("shared") {
            // The same key must sign every build so new APKs install as updates.
            // CI provides it from repository secrets (see .github/workflows/build.yml).
            // The committed signing.keystore is only a fallback until those secrets exist;
            // delete it (and its history) before the repository goes public.
            val ksFile = System.getenv("STM_KEYSTORE_FILE")
            storeFile = if (!ksFile.isNullOrEmpty()) file(ksFile) else file("signing.keystore")
            storePassword = System.getenv("STM_KEYSTORE_PASSWORD")?.takeIf { it.isNotEmpty() } ?: "stmobile"
            keyAlias = System.getenv("STM_KEY_ALIAS")?.takeIf { it.isNotEmpty() } ?: "stmobile"
            keyPassword = System.getenv("STM_KEY_PASSWORD")?.takeIf { it.isNotEmpty() } ?: "stmobile"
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
