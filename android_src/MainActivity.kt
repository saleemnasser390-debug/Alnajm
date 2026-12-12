package com.najm.najm_aljumla

import android.content.Intent
import android.net.Uri
import androidx.core.content.FileProvider
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import java.io.File

class NajmFileProvider : FileProvider()

class MainActivity : FlutterActivity() {
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "najm/share").setMethodCallHandler { call, result ->
            if (call.method == "whatsappImage") {
                val path: String = call.argument<String>("path") ?: ""
                val text: String = call.argument<String>("text") ?: ""
                val phone: String = call.argument<String>("phone") ?: ""
                try {
                    val file = File(path)
                    val uri: Uri = FileProvider.getUriForFile(this, applicationContext.packageName + ".najmfiles", file)
                    var sent = false
                    for (pkg in listOf("com.whatsapp", "com.whatsapp.w4b")) {
                        val intent = Intent(Intent.ACTION_SEND)
                        intent.type = "image/png"
                        intent.putExtra(Intent.EXTRA_STREAM, uri)
                        if (text.isNotEmpty()) intent.putExtra(Intent.EXTRA_TEXT, text)
                        if (phone.isNotEmpty()) intent.putExtra("jid", phone + "@s.whatsapp.net")
                        intent.setPackage(pkg)
                        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                        if (intent.resolveActivity(packageManager) != null) {
                            startActivity(intent)
                            sent = true
                            break
                        }
                    }
                    result.success(sent)
                } catch (e: Exception) {
                    result.error("share", e.message, null)
                }
            } else {
                result.notImplemented()
            }
        }
    }
}
