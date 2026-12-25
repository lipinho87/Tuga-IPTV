plugins {
    id("com.android.application")
}

val tugaApiBaseUrl = (project.findProperty("tugaApiBaseUrl") as String?
    ?: "https://tugaiptv-portal.tugaiptv.workers.dev")
    .trim().trimEnd('/')

android {
    namespace = "pt.novoiptv.app"
    compileSdk = 37

    defaultConfig {
        applicationId = "pt.novoiptv.app"
        minSdk = 23
        targetSdk = 37
        versionCode = 23
        versionName = "1.1.12"
        buildConfigField("String", "TUGA_API_BASE_URL", "\"${tugaApiBaseUrl.replace("\\", "\\\\").replace("\"", "\\\"")}\"")
    }

    // Every published APK must use the same key: Android refuses updates signed with another one,
    // and the device ID (and so the trial) depends on it. The key itself is never in the repository.
    val releaseKeystore = System.getenv("TUGA_KEYSTORE_FILE")
    if (!releaseKeystore.isNullOrBlank()) {
        signingConfigs.create("release") {
            storeFile = file(releaseKeystore)
            storePassword = System.getenv("TUGA_KEYSTORE_PASSWORD")
            keyAlias = System.getenv("TUGA_KEY_ALIAS")
            keyPassword = System.getenv("TUGA_KEYSTORE_PASSWORD")
        }
        buildTypes.getByName("release").signingConfig = signingConfigs.getByName("release")
    }

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation("androidx.core:core:1.19.1")
    val media3Version = "1.11.1"
    implementation("androidx.media3:media3-exoplayer:$media3Version")
    implementation("androidx.media3:media3-exoplayer-dash:$media3Version")
    implementation("androidx.media3:media3-exoplayer-hls:$media3Version")
    implementation("androidx.media3:media3-ui:$media3Version")
}
