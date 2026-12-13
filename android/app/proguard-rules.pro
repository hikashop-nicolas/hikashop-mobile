# Release R8 rules. Capacitor and Stripe Terminal bring their own consumer rules; these are the app's.

# Crash reports keep line numbers; Play maps names back with the uploaded mapping.
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

# Plugins loaded by name or reflection: every Capacitor plugin, secure storage, Stripe Terminal.
-keep @com.getcapacitor.annotation.CapacitorPlugin public class * {
    @com.getcapacitor.PluginMethod public <methods>;
}
-keep class com.aparajita.capacitor.securestorage.** { *; }
-keep class com.getcapacitor.community.stripe.terminal.** { *; }

# The WebView calls into Capacitor through @JavascriptInterface methods.
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

# Stripe keeps only some Kotlin facade parts; R8 moved the others and launch died on an IllegalAccessError.
-keepnames class kotlin.**Kt__**
-keepnames class kotlin.**Kt
