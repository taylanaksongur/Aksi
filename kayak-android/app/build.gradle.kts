// Snowbud Android: aksi.systems/snowboard sayfasını açar, konumu arka planda (ön plan servisi) kendisi gönderir.
// Sürüm numarası iOS ile ortak: GitHub Actions çalıştırma numarası (1.0.N).
plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val surumKod = (project.findProperty("surumKod") as String?)?.toInt() ?: 1
val anahtarDosya = System.getenv("SNOWBUD_KEYSTORE")

android {
    namespace = "systems.aksi.snowbud"
    compileSdk = 35
    defaultConfig {
        applicationId = "systems.aksi.snowbud"
        minSdk = 26
        targetSdk = 34
        versionCode = surumKod
        versionName = "1.0.$surumKod"
    }
    signingConfigs {
        if (anahtarDosya != null) {
            create("snowbud") {
                storeFile = file(anahtarDosya)
                storePassword = System.getenv("SNOWBUD_SIFRE")
                keyAlias = "snowbud"
                keyPassword = System.getenv("SNOWBUD_SIFRE")
                enableV1Signing = false
                enableV2Signing = true
                enableV3Signing = true
            }
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = false
            if (anahtarDosya != null) signingConfig = signingConfigs.getByName("snowbud")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
}
