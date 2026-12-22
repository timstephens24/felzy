package com.timstephens24.felzy.lab

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Android Keystore owns the non-exportable key. This app's preferences hold IV + ciphertext only. */
internal class AccountVault(context: Context, profile: String? = null) {
    // Keep the pre-existing unscoped names intact. A PIN unlock never populates the default vault.
    private val suffix = profile?.let { "." + UUID.nameUUIDFromBytes(it.toByteArray()) }.orEmpty()
    private val prefs = context.getSharedPreferences("providers$suffix", Context.MODE_PRIVATE)
    private val alias = "felzy.lab.session$suffix"
    private val device = context.getSharedPreferences("providers", Context.MODE_PRIVATE)
    // Keep a separate connection group for every locally unlocked profile.
    // A different member on a server never inherits the original member's credentials.
    fun connectionGroup(provider:String, member:String, fallback:String):String {
        if(member.isBlank())return fallback
        val key="service-member-$provider"
        val saved=prefs.getString(key,null)
        if(saved==null)prefs.edit().putString(key,member).apply()
        return if(saved==null || saved==member) "linked-v1$suffix" else fallback
    }
    // The source selection belongs to this unlocked vault and exact server member.
    fun homeIdentity(account:Account)=account.homeIdentity(suffix)
    fun primaryHome(account:Account):Boolean {
        val provider=account.browser?.dialect?.productName ?: "Plex"
        val member=account.browser?.userId ?: account.token
        if(member.isBlank())return false
        val linked=prefs.getString("service-member-$provider",null)
        if(account.browser!=null&&linked!=null&&linked!=member)return false
        val key="home-primary-$provider"
        val id=UUID.nameUUIDFromBytes(member.toByteArray()).toString()
        if(!prefs.contains(key))prefs.edit().putString(key,id).apply()
        return prefs.getString(key,null)==id
    }
    val hasSession get() = prefs.contains("session")
    val deviceId = device.getString("device", null) ?: UUID.randomUUID().toString().also {
        device.edit().putString("device", it).apply()
    }

    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(alias, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance("AES", "AndroidKeyStore")
        generator.init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
        return generator.generateKey()
    }

    private val providers = listOf("Plex","Jellyfin","Emby")
    fun stored() = providers.filter { prefs.contains("saved-$it") }

    fun read(provider: String? = null): Account? {
        val bytes = Base64.decode(prefs.getString(if (provider == null) "session" else "saved-$provider", null) ?: return null, Base64.NO_WRAP)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes, 0, 12))
        return Account.decode(cipher.doFinal(bytes, 12, bytes.size - 12).decodeToString())
    }

    private fun encoded(account: Account): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val bytes = cipher.iv + cipher.doFinal(account.encode().encodeToByteArray())
        return Base64.encodeToString(bytes, Base64.NO_WRAP)
    }

    fun save(account: Account) {
        val encoded = encoded(account)
        val provider = account.browser?.dialect?.productName ?: "Plex"
        check(prefs.edit().putString("session", encoded).putString("saved-$provider", encoded).commit())
    }

    val needsImport get() = !prefs.getBoolean("imported-v1", false) && !hasSession && stored().isEmpty()

    fun importAccounts(accounts: List<Account>) {
        if (!needsImport || accounts.isEmpty()) return
        val edit = prefs.edit()
        accounts.distinctBy { it.browser?.dialect }.forEach { account ->
            val provider = account.browser?.dialect?.productName ?: "Plex"
            if (!prefs.contains("saved-$provider")) edit.putString("saved-$provider",encoded(account))
        }
        check(edit.putString("session",encoded(accounts.first())).putBoolean("imported-v1",true).commit())
    }

    fun remove(provider:String,active:Boolean) {
        require(provider in providers)
        val change=prefs.edit().remove("saved-$provider").putBoolean("imported-v1",true)
        if(active) change.remove("session")
        check(change.commit())
    }

    fun clear() {
        val edit = prefs.edit().remove("session").putBoolean("imported-v1",true)
        providers.forEach { edit.remove("saved-$it") }
        check(edit.commit())
        KeyStore.getInstance("AndroidKeyStore").apply { load(null); deleteEntry(alias) }
    }
}
