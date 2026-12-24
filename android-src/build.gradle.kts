plugins {
    id("com.android.application") version "8.3.2"
    id("org.jetbrains.kotlin.android") version "1.9.22"
}

android {
    namespace = "com.netflex.app"
    compileSdk = 34
    buildToolsVersion = "34.0.0"

    defaultConfig {
        applicationId = "com.netflex.app"
        minSdk = 24
        targetSdk = 34
        versionCode = 21
        versionName = "3.0.0"

        val configuredStatusUrl = (
            (project.findProperty("statusApiUrl") as String?)
                ?: System.getenv("NETFLEX_STATUS_API_URL")
                ?: "https://ais-pre-e555zdiile66ph4kp6j4eg-297340517305.asia-southeast1.run.app/api/app/status"
        ).trim().replace("\\", "\\\\").replace("\"", "\\\"")
        buildConfigField("String", "STATUS_API_URL", "\"$configuredStatusUrl\"")
    }

    buildFeatures {
        buildConfig = true
    }

    sourceSets {
        getByName("main") {
            manifest.srcFile("AndroidManifest.xml")
            java.srcDirs("src")
            res.srcDirs("res")
            assets.srcDirs("assets")
        }
    }

    signingConfigs {
        create("release") {
            val ks = file("netflex-release.jks")
            if (ks.exists()) {
                storeFile = ks
                storePassword = System.getenv("NETFLEX_KS_PASS") ?: "netflex2026"
                keyAlias = "netflex"
                keyPassword = System.getenv("NETFLEX_KEY_PASS") ?: "netflex2026"
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            isShrinkResources = false
            val ks = file("netflex-release.jks")
            if (ks.exists()) {
                signingConfig = signingConfigs.getByName("release")
            }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_11
        targetCompatibility = JavaVersion.VERSION_11
    }

    kotlinOptions {
        jvmTarget = "11"
    }

    packaging {
        resources {
            excludes += setOf("META-INF/DEPENDENCIES", "META-INF/LICENSE*", "META-INF/NOTICE*")
        }
    }
}

dependencies {
    implementation("org.jetbrains.kotlin:kotlin-stdlib:1.9.22")
    implementation("androidx.core:core-ktx:1.12.0")
    implementation("androidx.appcompat:appcompat:1.6.1")
    implementation("androidx.mediarouter:mediarouter:1.7.0")
    implementation("com.google.android.gms:play-services-cast-framework:21.5.0")

    // Media3 ExoPlayer & Cast integration
    implementation("androidx.media3:media3-common:1.3.1")
    implementation("androidx.media3:media3-exoplayer:1.3.1")
    implementation("androidx.media3:media3-exoplayer-hls:1.3.1")
    implementation("androidx.media3:media3-cast:1.3.1")

    // Offline QR Code generation for TV browser pairing
    implementation("com.google.zxing:core:3.5.3")
}
