package com.Colota.colotaserver.keys

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.security.MessageDigest
import java.util.Locale

/** Written-down words are the only way back into an account, so any BIP-39 tool must read them the same. */
class RecoveryWordsTest {

    private val words = "hamster diagram private dutch cause delay private meat slide toddler razor book happy fancy " +
        "gospel tennis maple dilemma loan word shrug inflict delay length"

    @Test
    fun `the word list is BIP-39's English list, so one changed word can't make written-down words useless`() {
        val list = RecoveryWords::class.java.getResourceAsStream("/com/Colota/colotaserver/keys/bip39-english.txt")!!
            .bufferedReader().use { it.readLines() }
        val hash = MessageDigest.getInstance("SHA-256").digest((list.joinToString("\n") + "\n").toByteArray())
        assertEquals(
            "2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda",
            hash.joinToString("") { "%02x".format(it) }
        )
    }

    @Test
    fun `words match the official BIP-39 vectors`() {
        val vectors = mapOf(
            "00".repeat(32) to "abandon ".repeat(23) + "art",
            "7f".repeat(32) to "legal winner thank year wave sausage worth useful ".repeat(2) +
                "legal winner thank year wave sausage worth title",
            "80".repeat(32) to "letter advice cage absurd amount doctor acoustic avoid ".repeat(2) +
                "letter advice cage absurd amount doctor acoustic bless",
            "ff".repeat(32) to "zoo ".repeat(23) + "vote",
            "68a79eaca2324873eacc50cb9c6eca8cc68ea5d936f98787c60c7ebc74e6ce7c" to words
        )
        for ((hex, sentence) in vectors) {
            val entropy = hex.chunked(2).map { it.toInt(16).toByte() }.toByteArray()
            assertEquals(sentence, RecoveryWords.encode(entropy).joinToString(" "))
            assertArrayEquals(entropy, RecoveryWords.decode(sentence))
        }
    }

    @Test
    fun `a mistyped, swapped, unknown, missing or extra word is refused`() {
        val list = words.split(" ")
        val swapped = list.toMutableList().also { it[0] = list[1]; it[1] = list[0] }
        val changed = list.toMutableList().also { it[5] = "abandon" }
        val unknown = list.toMutableList().also { it[5] = "colota" }
        for (broken in listOf(swapped, changed, unknown, list.drop(1), list + list[0])) {
            assertNull(RecoveryWords.decode(broken.joinToString(" ")))
        }
    }

    @Test
    fun `upper case and extra whitespace between words are ignored`() {
        val typed = "  " + words.uppercase().replace(" ", " \n\t\u00A0\u3000 ") + " "
        assertArrayEquals(RecoveryWords.decode(words), RecoveryWords.decode(typed))
    }

    @Test
    fun `numbering, commas and line breaks from a copied list don't count as words`() {
        val numbered = words.split(" ").withIndex().joinToString(",\n") { (i, word) -> "${i + 1}. $word" }
        assertArrayEquals(RecoveryWords.decode(words), RecoveryWords.decode(numbered))
        assertEquals(24, RecoveryWords.split(numbered).size)
    }

    @Test
    fun `a Turkish keyboard's capital I and full-width letters read as the plain words`() {
        val turkish = words.uppercase(Locale.forLanguageTag("tr"))
        val fullWidth = words.map { if (it in 'a'..'z') it + 0xFEE0 else it }.joinToString("")
        assertArrayEquals(RecoveryWords.decode(words), RecoveryWords.decode(turkish))
        assertArrayEquals(RecoveryWords.decode(words), RecoveryWords.decode(fullWidth))
    }

    @Test
    fun `the words not on the list are named in order, so the field can point at each typo`() {
        val typed = RecoveryWords.split("hamstr diagram, colota private")
        assertEquals(listOf("hamstr", "colota"), RecoveryWords.unknown(typed))
        assertEquals(emptyList<String>(), RecoveryWords.unknown(RecoveryWords.split(words)))
    }
}
