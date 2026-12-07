package io.mywallet.app_air.walletcontext.globalStorage

/** The [present] addons back after a build ran without them, and the absent ones still to remember */
internal class AddonAbsence(val returned: Set<String>, val missed: Set<String>)

// An addon missed a build that recorded it and lacked it, or one that set the baseline before the addon's first record
internal fun addonAbsence(
    present: Set<String>,
    recorded: Set<String>,
    missed: Set<String>,
    hadBaseline: Boolean
): AddonAbsence {
    val allMissed = missed + (recorded - present)
    val returned = present.filterTo(mutableSetOf()) {
        it in allMissed ||
            (it !in recorded && hadBaseline)
    }
    return AddonAbsence(returned, allMissed - returned)
}
