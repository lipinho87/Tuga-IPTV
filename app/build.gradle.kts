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
        versionCode = 21
        versionName = "1.1.10"
        buildConfigField("String", "TUGA_API_BASE_URL", "\"${tugaApiBaseUrl.replace("\\", "\\\\").replace("\"", "\\\"")}\"")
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
