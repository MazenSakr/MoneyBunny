package expo.modules.smsreader

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Reads the device SMS inbox (read-only). Permission is requested from JS
 * with PermissionsAndroid; this module only checks it.
 */
class SmsReaderModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private fun hasPermission(): Boolean =
    context.checkSelfPermission(Manifest.permission.READ_SMS) == PackageManager.PERMISSION_GRANTED

  override fun definition() = ModuleDefinition {
    Name("SmsReader")

    Function("hasPermission") { hasPermission() }

    /** Messages received after `sinceMs`, newest first. `addresses` filters by sender (case-insensitive); empty = all. */
    AsyncFunction("readMessages") { sinceMs: Double, limit: Int, addresses: List<String> ->
      if (!hasPermission()) return@AsyncFunction emptyList<Map<String, Any?>>()
      val wanted = addresses.map { it.lowercase() }.toSet()
      val out = ArrayList<Map<String, Any?>>()
      val cursor = context.contentResolver.query(
        Uri.parse("content://sms/inbox"),
        arrayOf("_id", "address", "body", "date"),
        "date > ?",
        arrayOf(sinceMs.toLong().toString()),
        "date DESC"
      )
      cursor?.use { c ->
        val idIdx = c.getColumnIndexOrThrow("_id")
        val addrIdx = c.getColumnIndexOrThrow("address")
        val bodyIdx = c.getColumnIndexOrThrow("body")
        val dateIdx = c.getColumnIndexOrThrow("date")
        while (c.moveToNext() && out.size < limit) {
          val address = c.getString(addrIdx) ?: ""
          if (wanted.isNotEmpty() && !wanted.contains(address.lowercase())) continue
          out.add(
            mapOf(
              "id" to c.getLong(idIdx).toString(),
              "address" to address,
              "body" to (c.getString(bodyIdx) ?: ""),
              "date" to c.getLong(dateIdx).toDouble()
            )
          )
        }
      }
      out
    }

    /** Senders in the inbox with message counts, most frequent first (to pick your bank's sender ID). */
    AsyncFunction("senders") { limit: Int ->
      if (!hasPermission()) return@AsyncFunction emptyList<Map<String, Any?>>()
      val counts = HashMap<String, Int>()
      val latest = HashMap<String, String>()
      val cursor = context.contentResolver.query(
        Uri.parse("content://sms/inbox"),
        arrayOf("address", "body"),
        null,
        null,
        "date DESC"
      )
      cursor?.use { c ->
        val addrIdx = c.getColumnIndexOrThrow("address")
        val bodyIdx = c.getColumnIndexOrThrow("body")
        while (c.moveToNext()) {
          val address = c.getString(addrIdx) ?: continue
          counts[address] = (counts[address] ?: 0) + 1
          if (!latest.containsKey(address)) latest[address] = (c.getString(bodyIdx) ?: "").take(120)
        }
      }
      counts.entries
        .sortedByDescending { it.value }
        .take(limit)
        .map { mapOf("address" to it.key, "count" to it.value, "sample" to latest[it.key]) }
    }
  }
}
