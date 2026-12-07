package io.mywallet.app_air.walletcontext.globalStorage

import org.junit.Assert.assertEquals
import org.junit.Test

class AddonAbsenceTest {
    @Test
    fun aFreshInstallMissesNothing() {
        val absence = addonAbsence(setOf("addon"), emptySet(), emptySet(), hadBaseline = false)

        assertEquals(emptySet<String>(), absence.returned)
        assertEquals(emptySet<String>(), absence.missed)
    }

    @Test
    fun aBuildWithoutTheAddonRemembersItMissedIt() {
        val absence = addonAbsence(emptySet(), setOf("addon"), emptySet(), hadBaseline = true)

        assertEquals(emptySet<String>(), absence.returned)
        assertEquals(setOf("addon"), absence.missed)
    }

    @Test
    fun theAddonComesBackAfterARecordedAbsence() {
        val absence =
            addonAbsence(setOf("addon"), setOf("addon"), setOf("addon"), hadBaseline = true)

        assertEquals(setOf("addon"), absence.returned)
        assertEquals(emptySet<String>(), absence.missed)
    }

    @Test
    fun theAddonComesBackToABaselineSetWithoutIt() {
        val absence = addonAbsence(setOf("addon"), emptySet(), emptySet(), hadBaseline = true)

        assertEquals(setOf("addon"), absence.returned)
    }

    @Test
    fun anAddonPresentAllAlongDoesNotComeBack() {
        val absence =
            addonAbsence(setOf("addon"), setOf("addon"), emptySet(), hadBaseline = true)

        assertEquals(emptySet<String>(), absence.returned)
    }
}
