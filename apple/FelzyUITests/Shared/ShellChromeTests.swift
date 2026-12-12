#if os(iOS)
import UIKit
#elseif os(macOS)
import AppKit
#endif
import XCTest

/// The shell's chrome against the server `PLEZY_DEV_SERVER` names: a destination keeps its screen (its scroll, the
/// screen over its root) while another shows, without its toolbar; on Apple TV the remote's Menu over a screen pushed
/// on Home (which hides the tab bar) pops that screen, and leaves the app only at Home's root.
final class ShellChromeTests: FelzyUITestCase {
    private func server() throws -> String {
        try XCTUnwrap(
            ProcessInfo.processInfo.environment["PLEZY_DEV_SERVER"].flatMap { $0.isEmpty ? nil : $0 },
            "PLEZY_DEV_SERVER names the server"
        )
    }

    private func launch(_ destination: String = "home", settings: [String] = [], extra: [String] = []) throws {
        launchDev(settings: settings, arguments: ["--dev-server", try server(), "--dev-open", destination] + extra)
    }

    #if os(tvOS)
    func testTVRailOpensNestedLibraries() throws {
        try launch()
        require("home.screen", timeout: 60, "Home")
        let rail = require("nav.tv.rail", "the TV sidebar")
        let shelf = require("hub.continue_watching", "Continue Watching")
        let home = require("nav.home", "Home in the rail")
        XCTAssertTrue(waitUntil(15) { rail.frame.width < 125 })
        require("home.tv.spotlight", "details for the opening poster")
        XCTAssertTrue(waitUntil(5) { app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'card.' AND hasFocus == YES")).firstMatch.exists })
        let firstPoster = shelf.descendants(matching: .any).matching(
            NSPredicate(format: "identifier BEGINSWITH 'card.'")
        ).firstMatch
        let posterLeft = firstPoster.frame.minX
        let shelfLeft = shelf.frame.minX
        XCTAssertGreaterThanOrEqual(posterLeft, rail.frame.maxX + 20)
        XCTAssertLessThanOrEqual(posterLeft, rail.frame.maxX + 55)
        XCTAssertEqual(rail.frame.minX - app.windows.firstMatch.frame.minX, 14, accuracy: 3)
        XCTAssertFalse(element("nav.libraries").exists)
        shot("compact rail")
        let remote = XCUIRemote.shared

        remote.press(.left)
        XCTAssertTrue(waitUntil(5) { home.hasFocus && rail.frame.width > 180 })
        XCTAssertEqual(shelf.frame.minX, shelfLeft, accuracy: 2, "The rail overlays Home without shifting the shelf")
        let heading = require("nav.libraries", "Libraries section heading")
        XCTAssertGreaterThan(heading.frame.minY, home.frame.minY)
        let library = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'nav.library.' AND identifier != 'nav.library.manage'")).firstMatch
        let manage = require("nav.library.manage", "Edit Libraries at the end of the library list")
        XCTAssertEqual(manage.label, "Edit Libraries")
        XCTAssertTrue(library.exists)
        if ProcessInfo.processInfo.environment["PLEZY_EXPECT_LIVE_TV"] == "1" {
            let liveTv = require("nav.liveTv", "Live TV in the library section")
            XCTAssertGreaterThan(liveTv.frame.minY, library.frame.maxY)
            XCTAssertLessThan(liveTv.frame.minY, manage.frame.minY)
        }
        shot("expanded rail")

        remote.press(.up)
        let search = require("nav.search", "Search above Home")
        XCTAssertTrue(search.hasFocus)
        remote.press(.up)
        let profile = require("nav.profile", "the profile in the rail")
        let actions = require("nav.tv.profile.actions", "profile actions on focus")
        let settings = require("nav.profile.settings", "Settings in profile actions")
        XCTAssertGreaterThan(actions.frame.minX, profile.frame.minX)
        XCTAssertTrue(settings.exists)
        shot("profile actions")
        remote.press(.right)
        let switchProfile = require("nav.profile.editHome", "Edit Home Sections in the breakout")
        XCTAssertTrue(waitUntil(5) { switchProfile.hasFocus })
        remote.press(.down)
        let manageProfiles = require("nav.profile.manage", "Manage profiles in the breakout")
        for _ in 0..<5 where !manageProfiles.hasFocus { remote.press(.down) }
        XCTAssertTrue(waitUntil(5) { manageProfiles.hasFocus })
        for _ in 0..<8 where !settings.hasFocus {
            remote.press(.down)
            XCTAssertTrue(app.descendants(matching: .any).matching(
                NSPredicate(format: "hasFocus == YES AND identifier BEGINSWITH 'nav.profile.'")
            ).firstMatch.exists)
        }
        XCTAssertTrue(settings.hasFocus)
        remote.press(.select)
        let settingsTitle = require("settings.tv.title", "Settings opened from the profile menu")
        XCTAssertGreaterThan(rail.frame.width, 180)
        let focusedSettingsRow = app.descendants(matching: .any).matching(
            NSPredicate(format: "hasFocus == YES AND identifier BEGINSWITH 'settings.row.'")
        ).firstMatch
        XCTAssertTrue(waitUntil(5) { focusedSettingsRow.exists && !home.hasFocus })
        remote.press(.menu)
        XCTAssertTrue(settingsTitle.waitForNonExistence(timeout: 5))
        XCTAssertTrue(waitUntil(5) { settings.exists && settings.hasFocus })
        remote.press(.menu)
        XCTAssertTrue(waitUntil(5) { profile.hasFocus })
        for _ in 0..<12 where !manage.hasFocus { remote.press(.down) }
        XCTAssertTrue(manage.hasFocus)
        let manager = require("settings.page.manage_libraries", "Edit Libraries preview on sidebar focus")
        XCTAssertTrue(manager.staticTexts["Edit Libraries"].exists)
        let previewRow = require("settings.libraries.row.0.preview", "the first preview row")
        XCTAssertFalse(previewRow.isEnabled)
        let toggle = element("settings.libraries.row.0")
        XCTAssertTrue(waitUntil(5) {
            manager.frame.height < app.windows.firstMatch.frame.height
                && abs(manager.frame.maxY - manage.frame.maxY) < 24
        }, "A short Edit Libraries panel should end beside its sidebar row")
        let previewFrame = manager.frame
        shot("Edit Libraries preview")
        remote.press(.right)
        XCTAssertTrue(waitUntil(5) { toggle.exists && toggle.isEnabled && toggle.hasFocus })
        XCTAssertEqual(manager.frame, previewFrame)
        let originalValue = toggle.value as? String
        remote.press(.select)
        XCTAssertTrue(waitUntil(5) { toggle.value as? String != originalValue })
        remote.press(.select)
        XCTAssertTrue(waitUntil(5) { toggle.value as? String == originalValue })
        remote.press(.down)
        let nextToggle = require("settings.libraries.row.1", "the second library setting")
        XCTAssertTrue(waitUntil(5) { nextToggle.hasFocus })
        remote.press(.menu)
        XCTAssertTrue(waitUntil(5) { manage.hasFocus })
        XCTAssertFalse(profile.hasFocus, "Back must skip the profile shortcut")
        // The next Select is delivered to the Edit Libraries row if Back returned focus to it.
        remote.press(.select)
        XCTAssertTrue(waitUntil(5) { toggle.exists && toggle.isEnabled && toggle.hasFocus })
        remote.press(.left)
        XCTAssertTrue(waitUntil(5) { manage.exists && previewRow.exists && !toggle.exists })
        for _ in 0..<12 where !library.hasFocus { remote.press(.up) }
        XCTAssertTrue(library.hasFocus)
        XCTAssertTrue(manager.waitForNonExistence(timeout: 5))
        remote.press(.select)
        require("libraries.screen", "the selected library")
        XCTAssertFalse(element("libraries.library").exists)
        let grid = require("libraries.grid", timeout: 30, "the library grid")
        let focusedPoster = grid.descendants(matching: .any).matching(
            NSPredicate(format: "identifier BEGINSWITH 'card.' AND hasFocus == YES")
        ).firstMatch
        XCTAssertTrue(waitUntil(5) { focusedPoster.exists && rail.frame.width < 125 })
        remote.press(.menu)
        XCTAssertTrue(waitUntil(5) { home.hasFocus && rail.frame.width > 180 })
        remote.press(.right)
        XCTAssertTrue(waitUntil(5) { focusedPoster.exists && rail.frame.width < 125 })
        remote.press(.left)
        XCTAssertTrue(waitUntil(5) { home.hasFocus && rail.frame.width > 180 }, "A Left move from the library opens on Home")
        XCTAssertFalse(profile.hasFocus)
    }

    func testTVAlphabetAppliesTheLetterWhenFocusSettles() throws {
        try launch("libraries")
        let steps = LibrarySteps(test: self)
        require("libraries.grid", timeout: 30, "the Browse grid")
        let z = require("libraries.alpha.Z", timeout: 20, "the index's Z")
        steps.tvFocus([(.down, 2), (.right, 12)]) { steps.focused(prefix: "libraries.alpha.") }
        let focusedLetter = app.descendants(matching: .any).matching(
            NSPredicate(format: "hasFocus == YES AND identifier BEGINSWITH 'libraries.alpha.'")
        ).firstMatch
        XCTAssertTrue(focusedLetter.exists)
        XCTAssertEqual(focusedLetter.identifier, "libraries.alpha.A", "An Alpha poster enters on A")
        XCTAssertFalse(focusedLetter.isSelected, "Entering the alphabet does not apply the focused letter")

        steps.tvFocus([(.down, 30)]) { z.hasFocus }
        XCTAssertTrue(waitUntil(5) { z.hasFocus && z.isSelected })
        XCTAssertTrue(steps.card(prefix: "Zulu").exists(within: 15))
        let grid = element("libraries.grid")
        let cards = grid.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'card.'"))
            .allElementsBoundByIndex.filter { !$0.frame.isEmpty && grid.frame.intersects($0.frame) }
        let top = try XCTUnwrap(cards.map { $0.frame.minY }.min())
        let topRight = try XCTUnwrap(cards.filter { abs($0.frame.minY - top) < 2 }.max { $0.frame.minX < $1.frame.minX })
        XCUIRemote.shared.press(.menu)
        XCTAssertTrue(waitUntil(5) { topRight.hasFocus },
                      "Back should focus \(topRight.identifier), got \(steps.focusedCard(within: 1)?.identifier ?? "no poster")")
    }

    func testTVHomeLoadingKeepsTheFirstShelfPosition() throws {
        guard let slowServer = ProcessInfo.processInfo.environment["PLEZY_TEST_SLOW_HOME_SERVER"] else {
            throw XCTSkip("Requires a fixture with a slow Continue Watching response")
        }
        launchDev(arguments: ["--dev-server", slowServer, "--dev-open", "home"])
        let loading = require("home.continueWatching.loading", timeout: 45, "the Continue Watching placeholder")
        let loadingTop = loading.frame.minY
        shot("Home loading")
        let shelf = require("hub.continue_watching", timeout: 30, "the loaded Continue Watching shelf")
        XCTAssertEqual(shelf.frame.minY, loadingTop, accuracy: 8)
    }

    func testTVHomeStopsAtFirstPosterBeforeOpeningSidebar() throws {
        try launch()
        let shelf = require("hub.continue_watching", timeout: 60, "Continue Watching")
        let rail = require("nav.tv.rail", "the sidebar")
        let cards = shelf.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'card.'"))
        try XCTSkipUnless(cards.count > 1, "Requires two Continue Watching posters")
        let first = cards.element(boundBy: 0)
        let second = cards.element(boundBy: 1)
        XCTAssertTrue(waitUntil(8) { first.hasFocus })

        let remote = XCUIRemote.shared
        remote.press(.right)
        XCTAssertTrue(waitUntil(5) { second.hasFocus })
        remote.press(.left, forDuration: 1)
        XCTAssertTrue(waitUntil(5) { first.hasFocus })
        XCTAssertLessThan(rail.frame.width, 125)

        remote.press(.left)
        let home = require("nav.home", "the Home sidebar row")
        XCTAssertTrue(waitUntil(5) { home.hasFocus && rail.frame.width > 180 })
        XCTAssertFalse(element("nav.profile").hasFocus, "Entering the rail from the first poster should focus Home")
        XCTAssertFalse(element("nav.tv.profile.actions").exists)
    }

    func testTVFocusedHomeShelfMovesBelowTheSpotlight() throws {
        try launch()
        let spotlight = require("home.tv.spotlight", timeout: 60, "the Home details")
        let resume = require("hub.continue_watching", "Continue Watching")
        let cardQuery = NSPredicate(format: "identifier BEGINSWITH 'card.'")
        let first = resume.descendants(matching: .any).matching(cardQuery).firstMatch
        XCTAssertTrue(waitUntil(8) { first.exists && first.hasFocus })
        let firstShelfY = resume.frame.minY
        let spotlightY = spotlight.frame.minY
        let firstSize = first.frame.size
        let firstID = first.identifier
        let initialDetails = spotlight.label
        let remote = XCUIRemote.shared
        remote.press(.left)
        let home = require("nav.home", "Home in the sidebar")
        XCTAssertTrue(waitUntil(5) { home.hasFocus })
        XCTAssertEqual(first.frame.size, firstSize)
        remote.press(.right)
        XCTAssertTrue(waitUntil(5) { first.hasFocus })

        remote.press(.down)
        let next = app.descendants(matching: .any).matching(NSPredicate(
            format: "identifier BEGINSWITH 'card.' AND hasFocus == YES"
        )).firstMatch
        XCTAssertTrue(waitUntil(5) {
            next.exists && next.identifier != firstID && spotlight.label != initialDetails
        })
        let nextShelf = app.descendants(matching: .any).matching(NSPredicate(
            format: "identifier BEGINSWITH 'hub.' AND identifier != 'hub.continue_watching'"
        )).allElementsBoundByIndex.first { $0.frame.contains(next.frame) }
        let shelf = try XCTUnwrap(nextShelf, "the newly focused shelf")
        XCTAssertTrue(waitUntil(5) { abs(shelf.frame.minY - firstShelfY) < 3 })
        XCTAssertEqual(spotlight.frame.minY, spotlightY, accuracy: 2)

        XCUIRemote.shared.press(.up)
        XCTAssertTrue(waitUntil(5) { first.hasFocus && abs(resume.frame.minY - firstShelfY) < 3 })
        XCTAssertEqual(first.frame.size, firstSize)
    }

    func testTVResumesAtFirstHomePoster() throws {
        try launch()
        require("home.screen", timeout: 60, "Home")
        let shelf = require("hub.continue_watching", "Continue Watching")
        let first = shelf.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'card.'")).firstMatch
        XCTAssertTrue(waitUntil(8) { first.exists && first.hasFocus })
        let remote = XCUIRemote.shared
        remote.press(.left)
        let home = require("nav.home", "Home in the sidebar")
        XCTAssertTrue(waitUntil(5) { home.hasFocus })
        let systemSettings = XCUIApplication(bundleIdentifier: "com.apple.TVSettings")
        systemSettings.launch()
        XCTAssertTrue(systemSettings.wait(for: .runningForeground, timeout: 8))
        XCTAssertTrue(waitUntil(8) { app.state == .runningBackground || app.state == .runningBackgroundSuspended })
        app.activate()
        XCTAssertTrue(waitUntil(8) { first.exists && first.hasFocus })
    }

    func testTVHomeEditorIsAvailableInSettings() throws {
        try launch("settings")
        require("settings.tv.title", timeout: 60, "the Settings workspace")
        XCTAssertFalse(element("settings.tvPanel").exists)
        XCTAssertFalse(element("settings.profile.switch").exists)
        shot("Settings workspace")
        let general = require("settings.row.general", "General Settings")
        for _ in 0..<5 where !general.hasFocus { XCUIRemote.shared.press(.down) }
        XCTAssertTrue(general.hasFocus)
        XCUIRemote.shared.press(.select)
        require("settings.page.general", "General in the drawer")
        XCUIRemote.shared.press(.menu)
        require("settings.tv.title", "Settings after backing out of General")
        XCUIRemote.shared.press(.menu)
        require("home.screen", "Home after backing out of Settings")
        XCTAssertFalse(element("settings.tv.title").exists)
        try launch("settings")
        require("settings.tv.title", timeout: 60, "the Settings workspace")
        let edit = element("settings.editHomeSections")
        let focused = app.descendants(matching: .any).matching(NSPredicate(format: "hasFocus == true")).firstMatch
        func editingRowFocused() -> Bool {
            guard edit.exists else { return false }
            if edit.hasFocus { return true }
            return focused.exists && focused.frame.height < 140 && focused.frame.insetBy(dx: -4, dy: -4).contains(edit.frame)
        }
        for _ in 0..<22 where !editingRowFocused() {
            XCUIRemote.shared.press(.down)
        }
        XCTAssertTrue(editingRowFocused())
        XCUIRemote.shared.press(.select)
        let visibility = require("home.sections.visibility.continue_watching", "Continue Watching in the editor")
        require("home.sections.save", "Save in the TV editor")
        XCTAssertTrue(waitUntil(5) { visibility.hasFocus })
        let initialVisibility = visibility.value as? String
        XCUIRemote.shared.press(.select)
        XCTAssertTrue(waitUntil(5) { visibility.value as? String != initialVisibility })
        let moveDown = require("home.sections.down.continue_watching", "the move-down button")
        XCUIRemote.shared.press(.right)
        XCTAssertTrue(waitUntil(5) { moveDown.hasFocus })
        XCUIRemote.shared.press(.select)
        let moveUp = require("home.sections.up.continue_watching", "the move-up button")
        XCTAssertTrue(waitUntil(5) { moveUp.isEnabled })
    }
    #endif

    #if os(iOS)
    func testHomeUsesNavigationPickersInsteadOfShortcuts() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .phone)
        try launch()
        require("home.screen", timeout: 60, "Home")
        XCTAssertFalse(element("home.shortcuts").exists)
        pick("nav.libraries")
        pickLibraryFromBottomBar()
        if ProcessInfo.processInfo.environment["PLEZY_EXPECT_LIVE_TV"] == "1" {
            require("nav.liveTv", timeout: 30, "Live TV in the tab bar")
            pick("nav.liveTv")
            require("livetv.screen", "the Live TV guide")
            pick("nav.home")
            require("home.screen", "Home after leaving the guide")
        }
    }

    private func pickLibraryFromBottomBar() {
        let picker = require("nav.libraries.picker", "the Libraries picker")
        let library = picker.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'nav.library.' AND identifier != 'nav.library.manage'")).firstMatch
        XCTAssertTrue(library.waitForExistence(timeout: 20))
        library.tap()
        XCTAssertTrue(picker.waitForNonExistence(timeout: 10))
        require("libraries.screen", "the selected library")
        XCTAssertFalse(element("libraries.library").exists)
    }

    func testManageLibrariesFromPhonePicker() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .phone)
        try launch()
        require("home.screen", timeout: 60, "Home")
        pick("nav.libraries")
        require("nav.library.manage", "Manage Libraries in the picker").tap()
        require("settings.page.manage_libraries", "Manage Libraries settings")
    }

    func testHomeHeadingOpensSectionVisibilityEditor() throws {
        try launch()
        let row = "hub.continue_watching"
        require(row, timeout: 30, "Continue Watching")
        let heading = app.staticTexts["Continue Watching"]
        XCTAssertTrue(heading.exists)
        heading.press(forDuration: 1)
        let visibility = app.buttons["home.sections.visibility.continue_watching"]
        XCTAssertTrue(visibility.waitForExistence(timeout: 10))
        XCTAssertTrue(visibility.isSelected)
        let down = app.buttons["home.sections.down.continue_watching"]
        if down.exists, down.isEnabled {
            let original = down.frame.minY
            down.tap()
            XCTAssertGreaterThan(down.frame.minY, original)
            app.buttons["home.sections.up.continue_watching"].tap()
        }
        visibility.tap()
        XCTAssertFalse(visibility.isSelected)
        app.buttons["Save"].tap()
        XCTAssertTrue(element(row).waitForNonExistence(timeout: 10))

        let home = element("home.screen")
        let avatar = element("home.userMenu")
        if !avatar.isHittable { home.swipeDown() }
        avatar.tap()
        require("home.sections.edit", "Edit Home Sections in the profile panel").tap()
        XCTAssertFalse(visibility.isSelected)
        visibility.tap()
        XCTAssertTrue(visibility.isSelected)
        app.buttons["Save"].tap()
        XCTAssertTrue(element(row).waitForExistence(timeout: 10))
    }

    func testIPadUsesBottomNavigation() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad)
        try launch()
        require("home.screen", timeout: 60, "Home")
        let libraries = require("nav.libraries", "Libraries on the bottom bar")
        let bar = require("nav.touch.main", "the centered navigation group")
        let search = require("nav.search", "Search")
        let window = app.windows.firstMatch
        XCTAssertGreaterThan(libraries.frame.midY, window.frame.midY)
        XCTAssertEqual(bar.frame.midX, window.frame.midX, accuracy: 6)
        XCTAssertGreaterThan(search.frame.minX, bar.frame.maxX)
        pick("nav.libraries")
        let picker = require("nav.libraries.picker", "the Libraries picker")
        picker.swipeRight()
        XCTAssertTrue(picker.waitForNonExistence(timeout: 10))
        require("home.screen", "Home after dismissing Libraries")
        pick("nav.libraries")
        pickLibraryFromBottomBar()
    }

    func testAvatarOpensProfilePanelAndSettingsReturnsToHome() throws {
        try launch()
        require("home.screen", timeout: 60, "Home")
        XCTAssertFalse(element("nav.more").exists)
        require("home.userMenu", "the top-right profile button").tap()
        let panel = require("nav.more.picker", "the profile panel")
        require("home.userMenu.switch", "Switch Profile in the panel")
        let editHome = require("home.sections.edit", "Edit Home Sections in the profile panel")
        XCTAssertLessThan(editHome.frame.minY, require("nav.more.nav.downloads", "Downloads in the profile panel").frame.minY)
        editHome.tap()
        let save = app.buttons["Save"]
        XCTAssertTrue(save.waitForExistence(timeout: 10))
        save.tap()
        require("home.userMenu", "the profile button after editing Home").tap()
        shot("profile panel")
        require("nav.more.nav.settings", "Settings in the profile panel").tap()
        XCTAssertTrue(panel.waitForNonExistence(timeout: 10))
        require("settings.screen", "Settings")
        shot("settings sheet")
        XCTAssertFalse(element("settings.profile.switch").exists)
        XCTAssertFalse(app.staticTexts["Language, startup, and window behavior"].exists)
        let sheetHeader = require("settings.sheet.heading", "the Settings sheet header")
        let headerY = sheetHeader.frame.midY
        require("settings.row.general", "General Settings").tap()
        require("settings.page.general", "General Settings")
        let navigationBar = app.navigationBars.firstMatch
        let generalHeading = navigationBar.staticTexts.firstMatch
        XCTAssertTrue(generalHeading.waitForExistence(timeout: 5))
        XCTAssertEqual(generalHeading.frame.midY, headerY, accuracy: 4)
        navigationBar.buttons.firstMatch.tap()
        require("settings.sheet.heading", "the Settings header after going back")
        let start = sheetHeader.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
            .withOffset(CGVector(dx: app.windows.firstMatch.frame.midX - sheetHeader.frame.midX, dy: 0))
        let end = start.withOffset(CGVector(dx: 0, dy: 340))
        start.press(forDuration: 0.05, thenDragTo: end, withVelocity: .fast, thenHoldForDuration: 0)
        XCTAssertTrue(element("settings.screen").waitForNonExistence(timeout: 10))
        let avatar = require("home.userMenu", "the profile button after dismissing Settings")
        XCTAssertTrue(waitUntil(10) { avatar.isHittable })
        avatar.tap()
        require("nav.more.picker", "the reopened profile panel")
        XCTAssertFalse(element("settings.screen").exists)
    }

    func testHomeEditorIsAvailableInSettings() throws {
        try launch("settings")
        require("settings.screen", timeout: 60, "Settings")
        let edit = require("settings.editHomeSections", "Edit Home Sections below Manage Libraries")
        if !edit.isHittable { app.windows.firstMatch.swipeUp() }
        edit.tap()
        XCTAssertFalse(app.buttons["Edit"].exists)
        let handles = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Reorder'"))
        XCTAssertTrue(waitUntil(15) { handles.count >= 2 }, "the sections have drag handles")
        let firstLabel = handles.element(boundBy: 0).label
        let lastLabel = handles.element(boundBy: handles.count - 1).label
        let grip = app.buttons[firstLabel]
        let destination = app.buttons[lastLabel].coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 1))
            .withOffset(CGVector(dx: 0, dy: 36))
        grip.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
            .press(forDuration: 0.2, thenDragTo: destination, withVelocity: .slow, thenHoldForDuration: 0.3)
        XCTAssertTrue(waitUntil(5) { app.buttons[firstLabel].frame.midY > app.buttons[lastLabel].frame.midY })
    }
    #endif

    #if !os(tvOS)
    /// Home scrolled down, then Search, then Home again: Home is where it was left, not back at its top.
    func testADestinationKeepsItsScreenWhileAnotherShows() throws {
        try launch()
        require("home.screen", timeout: 60, "Home")
        let top = require("hub.continue_watching", timeout: 30, "Continue Watching")
        // Home's rows settle as the rest of its content comes.
        sleep(3)
        for _ in 0..<4 where onScreen(top) { scrollDown() }
        if onScreen(top) { fail("Home didn't scroll past Continue Watching") }
        shot("home scrolled")
        pick("nav.search")
        require("search.screen", "Search")
        pick("nav.home")
        require("home.screen", "Home again")
        // Gives Home time to come back where it was; checked after that it didn't go back to its top.
        sleep(1)
        shot("home again")
        XCTAssertFalse(onScreen(element("hub.continue_watching")), "Home kept its scroll: Continue Watching is still scrolled away")
    }

    /// Home scrolled down, then Movies (its row in the sidebar; Libraries' tab on the iPhone), then Home again: Home comes
    /// back on the row it was left on, at the same height.
    func testHomeComesBackOnTheRowItWasLeftOn() throws {
        #if os(iOS)
        let pad = UIDevice.current.userInterfaceIdiom == .pad
        if pad {
            launchDev(settings: ["always_keep_sidebar_open=true"], arguments: ["--dev-server", try server(), "--dev-open", "home"])
            // The sidebar beside the screens, as on the Mac.
            XCUIDevice.shared.orientation = .landscapeLeft
        } else {
            try launch()
        }
        let movies = pad ? "nav.library.Movies" : "nav.libraries"
        #else
        try launch()
        let movies = "nav.library.Movies"
        #endif
        require("home.screen", timeout: 90, "Home")
        let top = require("hub.continue_watching", timeout: 30, "Continue Watching")
        // Home's rows settle as the rest of its content comes.
        sleep(3)
        for _ in 0..<4 where onScreen(top) { scrollDown() }
        if onScreen(top) { fail("Home didn't scroll past Continue Watching") }
        // Lets the scroll come to rest before the rows are measured.
        sleep(1)
        let left = try XCTUnwrap(firstRowInSight(), "a row of Home's in sight")
        shot("home left")
        pick(movies)
        require("libraries.screen", timeout: 30, "Movies")
        pick("nav.home")
        require("home.screen", "Home again")
        let back = try XCTUnwrap(firstRowInSight(), "a row of Home's in sight again")
        shot("home again")
        XCTAssertEqual(back.id, left.id, "Home comes back on the row it was left on")
        XCTAssertEqual(back.top, left.top, accuracy: 2, "Home's first row in sight comes back at the same height")
    }

    /// The first of Home's rows (its hubs) whose foot is in sight under the window's top bars: its identifier and top.
    private func firstRowInSight() -> (id: String, top: CGFloat)? {
        let sight = app.windows.firstMatch.frame.minY + 80
        let rows = app.descendants(matching: .any).matching(NSPredicate(
            format: "identifier BEGINSWITH 'hub.' AND NOT identifier ENDSWITH '.viewAll' AND NOT (identifier IN %@)",
            ["hub.viewAll", "hub.totalResults"]
        )).allElementsBoundByIndex
        return rows.map { (id: $0.identifier, frame: $0.frame) }
            .filter { !$0.frame.isEmpty && $0.frame.maxY > sight }
            .min { $0.frame.minY < $1.frame.minY }
            .map { (id: $0.id, top: $0.frame.minY) }
    }

    #if os(macOS)
    /// A short window: the sidebar's list scrolls above its pinned footer (the running profile), which no row draws
    /// under.
    func testShortWindowSidebarListEndsAboveItsFooter() throws {
        try launch()
        require("home.screen", timeout: 60, "Home")
        pick("nav.libraries")
        let library = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'nav.library.'")).firstMatch
        XCTAssertTrue(library.exists(within: 30), "the sidebar's libraries")
        resizeWindow(by: -440)
        sleep(1)
        shot("short window sidebar")
        let profile = require("nav.profile", "the sidebar's profile")
        let list = app.outlines.containing(.any, identifier: "nav.home").firstMatch
        XCTAssertTrue(list.exists, "the sidebar's list")
        // The footer's ground, above and below the profile, shows no row: one colour, where a row's name drew before.
        let window = app.windows.firstMatch
        let image = window.screenshot().image
        let cg = try XCTUnwrap(image.cgImage(forProposedRect: nil, context: nil, hints: nil))
        let bitmap = NSBitmapImageRep(cgImage: cg)
        let scale = CGFloat(cg.width) / window.frame.width
        let xs = (list.frame.minX + 8)...(list.frame.maxX - 24)
        // Clear of the profile's edge and of the window's bottom edge, its border drawn there.
        for band in [(list.frame.maxY + 1)...(profile.frame.minY - 1), (profile.frame.maxY + 4)...(window.frame.maxY - 8)] where band.lowerBound < band.upperBound {
            var lightest: CGFloat = 0, darkest: CGFloat = 1
            for y in stride(from: band.lowerBound, through: band.upperBound, by: 1) {
                for x in stride(from: xs.lowerBound, through: xs.upperBound, by: 1) {
                    let px = Int((x - window.frame.minX) * scale), py = Int((y - window.frame.minY) * scale)
                    guard let colour = bitmap.colorAt(x: px, y: py)?.usingColorSpace(.deviceRGB) else { continue }
                    lightest = max(lightest, colour.brightnessComponent)
                    darkest = min(darkest, colour.brightnessComponent)
                }
            }
            XCTAssertLessThan(lightest - darkest, 0.2, "a row draws in the sidebar's footer between y \(band.lowerBound) and \(band.upperBound)")
        }
        resizeWindow(by: 440)
    }
    #endif

    /// A hidden destination's screen keeps its place on its stack and shows none of its controls: Home's View all (its
    /// sort in its title row), then Search, then Home again, on View all.
    func testAHiddenDestinationKeepsItsStackWithoutItsToolbar() throws {
        try launch()
        require("home.screen", timeout: 60, "Home")
        let viewAll = app.descendants(matching: .any)
            .matching(NSPredicate(format: "identifier BEGINSWITH 'hub.' AND identifier ENDSWITH '.viewAll'")).firstMatch
        XCTAssertTrue(viewAll.exists(within: 30), "a hub's View all")
        // Clear of the tab bar at the foot, which would take the press; a bar along the side (`besideVerticalBar`) leaves
        // the foot free.
        let window = app.windows.firstMatch.frame
        let foot: CGFloat = besideVerticalBar.width < window.width ? 40 : 160
        for _ in 0..<8 where !(onScreen(viewAll) && viewAll.frame.maxY < window.maxY - foot) { scrollDown() }
        hit(viewAll)
        require("hubDetail.sort", timeout: 20, "View all's sort")
        pick("nav.search")
        require("search.screen", "Search")
        shot("search over a hidden view all")
        let sort = element("hubDetail.sort")
        XCTAssertFalse(sort.exists && sort.isHittable, "Search shows without View all's sort")
        pick("nav.home")
        require("hubDetail", "Home again, still on View all")
    }

    /// A movie open over Home and Settings on its General page: switching between them (three times) shows each on its
    /// page as it was left. A stack the sidebar replaces empties its path as it goes; taken for a Back, it left the
    /// next destination on its root, under the page the navigator still had on top (Home without the movie; Settings'
    /// hub drawn before its General page).
    func testDestinationsComeBackOnTheirPages() throws {
        try launch()
        require("home.screen", timeout: 90, "Home")
        openMovie("Two Versions")
        openSettingsFromAnotherDestination()
        require("settings.screen", timeout: 30, "Settings")
        sleep(2)
        hit(require("settings.row.general", "Settings' General row"))
        require("settings.page.general", "General")
        for round in 1...3 {
            returnToMovieFromSettings()
            if !element("detail.screen").exists(within: 10) { fail("Home lost the movie open over it (return \(round))") }
            openSettingsFromAnotherDestination()
            if !element("settings.page.general").exists(within: 10) { fail("Settings lost its General page (return \(round))") }
        }
        shot("settings still on general")
        returnToMovieFromSettings()
        require("detail.screen", "Home still on the movie")
        shot("home still on the movie")
    }

    private func openSettingsFromAnotherDestination() {
        #if os(iOS)
        pick("nav.search")
        require("home.userMenu", "Search's profile button").tap()
        require("nav.more.nav.settings", "Settings in the profile panel").tap()
        #else
        pick("nav.profile")
        pick("nav.profile.settings")
        #endif
    }

    private func returnToMovieFromSettings() {
        #if os(iOS)
        require("settings.close", "Close Settings").tap()
        require("search.screen", "Search after dismissing Settings")
        pick("nav.home")
        #else
        pick("settings.mac.close")
        #endif
    }

    /// Opens `title`'s card on Home, scrolling down to it.
    private func openMovie(_ title: String) {
        let card = app.descendants(matching: .any)
            .matching(NSPredicate(format: "identifier BEGINSWITH 'card.' AND label BEGINSWITH %@", title)).firstMatch
        if !card.exists(within: 60) { fail("no \(title) card on Home") }
        // Home's rows settle as the rest of its content comes.
        sleep(3)
        for _ in 0..<8 where !onScreen(card) {
            #if os(macOS)
            element("home.screen").scroll(byDeltaX: 0, deltaY: -300)
            #else
            element("home.screen").swipeUp()
            #endif
            _ = waitUntil(1) { onScreen(card) }
        }
        hit(card)
        require("detail.screen", timeout: 30, "\(title)'s detail over Home")
        // Lets the detail's push finish before the next pick.
        sleep(2)
    }

    /// The destinations' tabs (the bar's buttons, the Mac's sidebar rows) carry their identifiers and their names
    /// (VoiceOver reads them) from launch, and again after the shell goes offline (Downloads and Settings alone) and comes
    /// back online; each picked then shows its screen.
    func testTabsKeepTheirNamesThroughOffline() throws {
        try launch()
        require("home.screen", timeout: 60, "Home")
        requireTabs("at launch")
        changeDevSetting("offline=true")
        require("offline.reconnect", timeout: 30, "the offline line")
        let settings = require("nav.settings", timeout: 20, "Settings' tab while offline")
        XCTAssertEqual(name(of: settings), "Settings", "Settings' tab keeps its name while offline")
        let downloads = require("nav.downloads", timeout: 20, "Downloads' tab while offline")
        XCTAssertEqual(name(of: downloads), "Downloads", "Downloads' tab reads as Downloads while offline")
        XCTAssertFalse(element("nav.libraries").exists, "no Libraries tab while offline")
        changeDevSetting("offline=false")
        if !element("offline.reconnect").waitForNonExistence(timeout: 30) { fail("the shell doesn't come back online") }
        requireTabs("back online")
        #if os(macOS)
        openSettingsFromAnotherDestination()
        require("settings.screen", "Settings")
        #endif
        pick("nav.search")
        require("search.screen", "Search")
        pick("nav.home")
        require("home.screen", "Home")
        shot("tabs back online")
    }

    private func requireTabs(_ when: String) {
        #if os(macOS)
        let tabs = [("nav.home", "Home"), ("nav.downloads", "Downloads"), ("nav.search", "Search"), ("nav.libraries", "Libraries")]
        XCTAssertFalse(element("nav.settings").exists, "Settings is in the profile panel \(when)")
        #else
        let tabs = [("nav.home", "Home"), ("nav.libraries", "Libraries"), ("nav.search", "Search")]
        for id in ["nav.more", "nav.downloads", "nav.settings"] {
            XCTAssertFalse(element(id).exists, "\(id) is absent from the online tab bar \(when)")
        }
        #endif
        for (id, name) in tabs {
            let tab = require(id, "\(name)'s tab \(when)")
            XCTAssertEqual(self.name(of: tab), name, "\(id) reads as \(name) \(when)")
        }
    }

    #if os(iOS)
    /// The fake Seerr (`PLEZY_SEERR_URL`, else the lab's), a run of its own: connected, it shows Explore.
    private let seerrUrl = "\(ProcessInfo.processInfo.environment["PLEZY_SEERR_URL"] ?? "http://192.168.0.15:28099")/run/\(UUID().uuidString)"

    func testExploreStaysOnTheBottomBar() throws {
        try launch(extra: ["--dev-seerr", "maestro@plezy.test:maestro@\(seerrUrl)"])
        require("home.screen", timeout: 60, "Home")
        let explore = require("nav.explore", timeout: 30, "Explore's tab with a Seerr connected")
        XCTAssertGreaterThan(require("nav.search", "Search").frame.minX, explore.frame.maxX)
        explore.tap()
        require("explore.screen", "Explore after tapping its tab")
        XCTAssertTrue(explore.isSelected)
        pick("nav.libraries")
        require("nav.libraries.picker", "Libraries over Explore")
        require("nav.picker.close", "Close Libraries").tap()
        require("explore.screen", "Explore after closing Libraries")
        XCTAssertTrue(explore.isSelected)
        XCTAssertFalse(element("nav.more").exists)
        XCTAssertFalse(element("nav.downloads").exists)
        XCTAssertFalse(element("nav.settings").exists)
        require("home.userMenu", "the profile button").tap()
        require("nav.more.nav.downloads", "Downloads in the profile panel").tap()
        require("downloads.screen", "Downloads")
    }
    #endif

    /// An artist opened over Home, the sidebar shown (iPad, the Mac): its server's Music library is the highlighted row,
    /// not Home, and every destination keeps its row; Home picked then goes back to its root, highlighted again. On an
    /// iPad in portrait the sidebar lies over the screen and the pick hides it: the floating tab bar then shows Home
    /// selected, with no Music tab to highlight.
    func testAnArtistOverHomeHighlightsItsMusicLibrary() throws {
        #if os(iOS)
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad, "the iPhone's tab bar has no library rows")
        launchDev(settings: ["always_keep_sidebar_open=true"], arguments: ["--dev-server", try server(), "--dev-open-music", "artist=Plezy Test Artist"])
        #else
        launchDev(arguments: ["--dev-server", try server(), "--dev-open-music", "artist=Plezy Test Artist"])
        #endif
        require("music.artist", timeout: 90, "the artist")
        XCTAssertTrue(sidebarLibrary("Music").waitForExistence(timeout: 30))
        require("nav.home", "Home's row")
        if !waitUntil(10, { sidebarLibrary("Music").isSelected }) { fail("the artist over Home leaves Music's row unhighlighted") }
        XCTAssertFalse(selected("nav.home"), "Home's row isn't highlighted over the artist")
        requireTabs("over the artist")
        // Lets the highlight's animation finish before the shot.
        sleep(2)
        shot("artist over home highlights music")
        pick("nav.home")
        require("home.screen", "Home's root once Home is picked")
        let music = sidebarLibrary("Music")
        if !waitUntil(10, { selected("nav.home") && !(music.exists && music.isSelected) }) { fail("Home's row isn't highlighted at Home's root") }
        shot("home highlighted again")
    }

    /// A movie opened from its card on Home, the sidebar shown (iPad, the Mac): its own library, Movies, is the
    /// highlighted row, not Home nor another library.
    func testAMovieOpenedFromHomeHighlightsItsLibrary() throws {
        #if os(iOS)
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad, "the iPhone's tab bar has no library rows")
        launchDev(settings: ["always_keep_sidebar_open=true"], arguments: ["--dev-server", try server(), "--dev-open", "home"])
        // In portrait the sidebar overlays Home, and a tap on a card only closes it.
        XCUIDevice.shared.orientation = .landscapeLeft
        #else
        launchDev(arguments: ["--dev-server", try server(), "--dev-open", "home"])
        #endif
        require("home.screen", timeout: 90, "Home")
        XCTAssertTrue(sidebarLibrary("Movies").waitForExistence(timeout: 30))
        let card = app.descendants(matching: .any)
            .matching(NSPredicate(format: "identifier BEGINSWITH 'card.' AND label BEGINSWITH 'Two Versions'")).firstMatch
        if !card.exists(within: 60) { fail("no Two Versions card on Home") }
        // Home's rows settle as the rest of its content comes.
        sleep(3)
        for _ in 0..<6 where !card.isHittable {
            #if os(macOS)
            element("home.screen").scroll(byDeltaX: 0, deltaY: -300)
            #else
            element("home.screen").swipeUp()
            #endif
            _ = waitUntil(1) { card.isHittable }
        }
        #if os(macOS)
        card.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).click()
        #else
        card.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        #endif
        require("detail.screen", timeout: 30, "the movie's detail")
        if !waitUntil(10, { sidebarLibrary("Movies").isSelected }) { fail("the movie over Home leaves Movies' row unhighlighted") }
        XCTAssertFalse(selected("nav.home"), "Home's row isn't highlighted over the movie")
        requireTabs("over the movie")
        // Lets the highlight's animation finish before the shot.
        sleep(2)
        shot("movie over home highlights movies")
    }

    /// Downloads shown, the sidebar shown (iPad, the Mac): its own row is highlighted, no library's, not even the one
    /// Libraries has selected.
    func testDownloadsHighlightNoLibrary() throws {
        #if os(iOS)
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad, "the iPhone's tab bar has no library rows")
        launchDev(settings: ["always_keep_sidebar_open=true"], arguments: ["--dev-server", try server(), "--dev-open", "downloads"])
        XCUIDevice.shared.orientation = .landscapeLeft
        #else
        launchDev(arguments: ["--dev-server", try server(), "--dev-open", "downloads"])
        #endif
        require("downloads.screen", timeout: 90, "the Downloads screen")
        XCTAssertTrue(sidebarLibrary("Movies").waitForExistence(timeout: 30))
        // The libraries' section selects its first library meanwhile.
        sleep(3)
        let rows = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'nav.library.'")).allElementsBoundByIndex
        let highlighted = rows.map(\.identifier).filter(selected)
        XCTAssertEqual(highlighted, [], "a library's row is highlighted over the downloads")
        XCTAssertTrue(selected("nav.downloads"), "Downloads' row is highlighted over the downloads")
        shot("downloads highlight no library")
    }

    /// Movies, then Shows and its Maestro Show, then Home, then Movies again, the sidebar shown (iPad, the Mac): Movies
    /// shows its grid with its row highlighted, not the show left open under Shows (with Shows highlighted again).
    func testALibraryPickedOverATitleLeftOpenInAnotherShowsItsGrid() throws {
        #if os(iOS)
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad, "the iPhone's tab bar has no library rows")
        launchDev(settings: ["always_keep_sidebar_open=true"], arguments: ["--dev-server", try server(), "--dev-open", "home"])
        XCUIDevice.shared.orientation = .landscapeLeft
        #else
        try launch()
        #endif
        require("home.screen", timeout: 90, "Home")
        XCTAssertTrue(sidebarLibrary("Movies").waitForExistence(timeout: 30))
        hit(sidebarLibrary("Movies"))
        require("libraries.grid", timeout: 30, "Movies' grid")
        hit(sidebarLibrary("Shows"))
        let show = app.descendants(matching: .any)
            .matching(NSPredicate(format: "identifier BEGINSWITH 'card.' AND label BEGINSWITH 'Maestro Show'")).firstMatch
        if !show.exists(within: 30) { fail("no Maestro Show card in Shows") }
        _ = waitUntil(5) { show.isHittable }
        hit(show)
        require("detail.screen", timeout: 30, "Maestro Show's detail")
        pick("nav.home")
        require("home.screen", "Home")
        hit(sidebarLibrary("Movies"))
        require("libraries.grid", timeout: 20, "Movies' grid again")
        // The show came back from about half a second after the click and stayed.
        sleep(2)
        shot("movies again")
        XCTAssertFalse(element("detail.screen").exists, "Movies shows its grid, not the show left open under Shows")
        #if os(iOS)
        XCTAssertFalse(element("libraries.library").exists)
        #endif
        XCTAssertTrue(sidebarLibrary("Movies").isSelected, "Movies' row is highlighted")
        XCTAssertFalse(sidebarLibrary("Shows").isSelected, "Shows' row isn't highlighted")
    }

    private func sidebarLibrary(_ title: String) -> XCUIElement {
        #if os(iOS)
        let steps = LibrarySteps(test: self)
        if !element("nav.library.manage").exists { steps.openLibraryNavigation() }
        return steps.libraryRow(title)
        #else
        return element("nav.library.\(title)")
        #endif
    }

    /// Whether the sidebar row `id` names is the selected one (on the Mac the row's button, which the list's own
    /// selection never is).
    private func selected(_ id: String) -> Bool {
        element(id).isSelected
    }

    /// A tab's name as VoiceOver reads it: the bar button's label, or on the Mac the sidebar row's text (its value).
    private func name(of tab: XCUIElement) -> String {
        #if os(macOS)
        tab.label.isEmpty ? (tab.value as? String) ?? "" : tab.label
        #else
        tab.label
        #endif
    }
    #endif

    #if os(tvOS)
    /// Over a screen on Home, Menu pops the screen and stays in the app; at Home's root it leaves.
    func testMenuOverAScreenPopsIt() throws {
        try launch()
        require("home.screen", timeout: 60, "Home")
        // Home's rows settle and take the focus as its content comes.
        sleep(4)
        // Below Continue Watching (whose cards play) and Home's shortcuts, a hub's card opens its detail.
        XCUIRemote.shared.press(.down)
        // Paces the presses so the focus engine takes each one.
        sleep(1)
        XCUIRemote.shared.press(.down)
        sleep(1)
        XCUIRemote.shared.press(.select)
        require("detail.play", timeout: 30, "the card's detail")
        _ = waitUntil(5) { !app.tabBars.firstMatch.isHittable }
        XCTAssertFalse(app.tabBars.firstMatch.isHittable, "a pushed detail hides the tab bar")
        shot("detail without tab bar")
        XCUIRemote.shared.press(.menu)
        _ = waitUntil(5) { !element("detail.play").exists }
        XCTAssertEqual(app.state, .runningForeground, "Menu over the detail stays in the app")
        XCTAssertFalse(element("detail.play").exists, "and pops the detail")
        require("home.screen", "Home")
        for _ in 0..<2 where app.state == .runningForeground {
            // Paces the presses so each Menu lands after the last one's transition.
            sleep(2)
            XCUIRemote.shared.press(.menu)
        }
        if !app.wait(for: .runningBackground, timeout: 10) { fail("Menu at Home's root didn't leave for the home screen") }
    }

    #else
    private func onScreen(_ element: XCUIElement) -> Bool {
        guard element.exists else { return false }
        let frame = element.frame
        return !frame.isEmpty && app.windows.firstMatch.frame.insetBy(dx: 0, dy: 40).contains(frame)
    }

    /// A destination of the chrome picked: its tab, or its row in the Mac's sidebar. On iPhone Search's keyboard covers
    /// the tab bar: dragged away first.
    private func pick(_ id: String) {
        #if os(macOS)
        if id.hasPrefix("nav.library."), !element(id).exists {
            hit(require("nav.libraries", "Libraries disclosure"))
        }
        #elseif os(iOS)
        // On Search, a tap off the field (its empty prompt) puts the keyboard away, as in the system's apps.
        if element("search.screen").exists, app.keyboards.count > 0 {
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.35)).tap()
            _ = waitUntil(3) { app.keyboards.count == 0 }
        }
        #endif
        hit(element(id))
    }

    private func hit(_ target: XCUIElement) {
        #if os(macOS)
        target.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).click()
        #else
        target.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        #endif
        // Paces the taps on the chrome so each lands after the last one's transition.
        sleep(1)
    }

    private func scrollDown() {
        #if os(macOS)
        element("home.screen").scroll(byDeltaX: 0, deltaY: -400)
        #else
        // On the window: a gesture not aimed at an element can miss the app on the iPhone Duo, whose screens are two.
        app.windows.firstMatch.swipeUp()
        #endif
        // Lets the scroll come to rest before what's on screen is read.
        sleep(1)
    }
    #endif
}
