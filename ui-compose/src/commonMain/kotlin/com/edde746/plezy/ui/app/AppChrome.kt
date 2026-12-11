package com.edde746.plezy.ui.app

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import com.edde746.plezy.ui.components.LocalSettingsPanelBounds
import com.edde746.plezy.ui.components.TvSidebarMenu
import com.edde746.plezy.ui.navigation.TvSidebarIconSize
import com.edde746.plezy.ui.navigation.TvSidebarRowHeight
import com.edde746.plezy.ui.onboarding.ProfileSwitchLoading
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.withFrameNanos
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.sp
import com.edde746.plezy.presentation.settings.SettingsPageId
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import com.edde746.plezy.ui.adaptive.LocalWindowLayout
import com.edde746.plezy.ui.theme.LocalAndroidChrome
import com.edde746.plezy.ui.theme.AndroidChrome
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.edde746.plezy.app.AppSession
import com.edde746.plezy.presentation.home.UserMenuAction
import com.edde746.plezy.presentation.navigation.AuthErrorBannerUi
import com.edde746.plezy.presentation.navigation.Route
import com.edde746.plezy.presentation.navigation.TopLevelDestination
import com.edde746.plezy.strings.T
import com.edde746.plezy.ui.components.ButtonStyle
import com.edde746.plezy.ui.components.ConfirmDialog
import com.edde746.plezy.ui.components.ItemMenu
import com.edde746.plezy.ui.components.ItemMenuEntry
import com.edde746.plezy.ui.components.PlezyButton
import com.edde746.plezy.ui.components.PlezySurface
import com.edde746.plezy.ui.components.TimedToast
import com.edde746.plezy.ui.icons.PlezyIcons
import com.edde746.plezy.ui.onboarding.ProfileAvatar
import com.edde746.plezy.ui.probe.layoutProbe
import com.edde746.plezy.ui.theme.LocalAppearance
import com.edde746.plezy.ui.theme.PlezyColors
import com.edde746.plezy.ui.theme.LocalPlezyDimens

/**
 * The running profile's avatar at the foot of the rail and the TV column ([expanded]: its name beside it, the open TV
 * column), with an offline mark on its corner while the device is offline. It opens the profile menu: the other
 * profiles to switch to (a PIN asked where one guards it), Manage profiles, Settings and Log out (asked first). Phones,
 * which have neither, reach profiles from Settings. Harness names: `nav.profile`, `nav.profile.menu.<i>`,
 * `nav.offline`.
 */
@Composable
internal fun ProfileButton(
    app: AppSession,
    offline: Boolean,
    expanded: Boolean,
    televisionMenu: Boolean = false,
    handheldMenu: Boolean = false,
    settingsOverlay: Boolean = false,
    tvFocus: FocusRequester? = null,
    onTvMenuEntered: (Boolean) -> Unit = {},
    onEditHome: () -> Unit = {},
) {
    val state by app.userMenu.state.collectAsState()
    val desktopSidebar = LocalWindowLayout.current.desktopSidebar
    var open by remember { mutableStateOf(false) }
    var focused by remember { mutableStateOf(false) }
    var restoringFocus by remember { mutableStateOf(false) }
    LaunchedEffect(restoringFocus) {
        if (restoringFocus) {
            // Let the TV panel release focus and the sidebar avatar receive it before removing the highlight.
            withFrameNanos { }
            withFrameNanos { }
            restoringFocus = false
        }
    }
    val enterDirection = if (LocalLayoutDirection.current == LayoutDirection.Rtl) Key.DirectionLeft else Key.DirectionRight
    val enterMenu = {
        open = true
        if (televisionMenu) onTvMenuEntered(true)
    }
    val active = state.active
    val avatarSize = if (televisionMenu) TvSidebarIconSize else AvatarSize
    val avatarStart = if (televisionMenu) (48.dp - avatarSize) / 2 else AvatarInset
    val avatarTop = if (televisionMenu) (TvSidebarRowHeight - avatarSize) / 2 else AvatarInset
    Box {
        PlezySurface(
            onClick = enterMenu,
            enabled = !state.switching,
            shape = CircleShape,
            color = Color.Transparent,
            grows = !televisionMenu,
            contentColor = if (televisionMenu && LocalAndroidChrome.current) AndroidChrome.primary else MaterialTheme.colorScheme.onSurface,
            drawnFocused = !LocalAndroidChrome.current && televisionMenu && (focused || (open || restoringFocus) && !settingsOverlay),
            modifier = (if (televisionMenu) Modifier.fillMaxWidth() else Modifier)
                .then(if (televisionMenu && tvFocus != null) Modifier.focusRequester(tvFocus) else Modifier)
                .layoutProbe("nav.profile").onFocusChanged { focused = it.isFocused }
                .onPreviewKeyEvent { event ->
                    if (televisionMenu && expanded && focused && event.type == KeyEventType.KeyDown && event.key == enterDirection) {
                        enterMenu()
                        true
                    } else false
                }.semantics { contentDescription = T.screens.switchProfile },
        ) {
            Row(
                (if (televisionMenu) Modifier.height(TvSidebarRowHeight) else Modifier.padding(AvatarInset))
                    .then(if (expanded) Modifier.padding(end = 12.dp) else Modifier),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(if (televisionMenu) 8.dp else 12.dp),
            ) {
                Box(if (televisionMenu) Modifier.width(48.dp) else Modifier, contentAlignment = Alignment.Center) {
                    if (active != null) {
                        ProfileAvatar(active.name, active.avatarUrl, avatarSize, locked = false)
                    } else {
                        Icon(PlezyIcons.Person, contentDescription = null, Modifier.size(avatarSize))
                    }
                }
                if (expanded && active != null) {
                    val nameStyle = if (televisionMenu) MaterialTheme.typography.titleMedium.copy(fontSize = 12.sp)
                        else MaterialTheme.typography.titleSmall
                    Text(
                        active.name,
                        if (televisionMenu) Modifier.weight(1f) else Modifier,
                        style = nameStyle, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    )
                    if (televisionMenu) {
                        val showChevron = !focused && !open && !restoringFocus && !settingsOverlay
                        Icon(PlezyIcons.ChevronRight, null, Modifier.size(TvSidebarIconSize),
                            tint = if (showChevron) Color.White else Color.Transparent)
                    }
                }
            }
        }
        if (offline) {
            // Over the avatar's lower trailing corner, outside the button's circle (which would cut it).
            Surface(
                Modifier
                    .padding(start = avatarStart + avatarSize - MarkSize + MarkOverhang, top = avatarTop + avatarSize - MarkSize + MarkOverhang)
                    .size(MarkSize)
                    .layoutProbe("nav.offline"),
                shape = CircleShape,
                color = PlezyColors.Background,
            ) {
                Box(contentAlignment = Alignment.Center) { Icon(PlezyIcons.CloudOff, contentDescription = null, Modifier.size(14.dp), tint = PlezyColors.TextMuted) }
            }
        }
        val entries = if (televisionMenu || handheldMenu) buildList {
            add(ItemMenuEntry(T.discover.editHomeSections, "editHome", icon = PlezyIcons.Edit, onClick = onEditHome))
            if (app.downloads != null) add(ItemMenuEntry(T.navigation.downloads, "downloads", icon = PlezyIcons.Download) {
                app.shell.openAtRoot(TopLevelDestination.DOWNLOADS)
            })
            add(ItemMenuEntry(T.watchTogether.title, "watchTogether", icon = PlezyIcons.Group) { app.navigator.navigate(Route.WatchTogether) })
            add(ItemMenuEntry(UserMenuAction.MANAGE_PROFILES.label, "manageProfiles", icon = PlezyIcons.Groups) { app.userMenu.act(UserMenuAction.MANAGE_PROFILES) })
            add(ItemMenuEntry(T.common.settings, "settings", icon = PlezyIcons.Settings) {
                if (desktopSidebar) app.openSettings()
                else app.navigator.navigate(Route.SettingsPage(SettingsPageId.HUB))
            })
            add(ItemMenuEntry(T.screens.switchProfile, "switchProfile", icon = PlezyIcons.SwapHoriz) { app.navigator.navigate(Route.ProfilePicker(required = false)) })
            add(ItemMenuEntry(T.common.logout, "logout", destructive = true, icon = PlezyIcons.Logout) { app.userMenu.act(UserMenuAction.LOGOUT) })
        } else state.profiles.map { profile ->
            ItemMenuEntry(profile.name, probe = "profile.${profile.id}", contentLabel = true, icon = if (profile.locked) PlezyIcons.Lock else null) {
                app.userMenu.switchTo(profile.id)
            }
        } + state.actions.map { action ->
            ItemMenuEntry(action.label, probe = action.name.lowercase(), destructive = action == UserMenuAction.LOGOUT) { app.userMenu.act(action) }
        }
        val header: (@Composable androidx.compose.foundation.layout.RowScope.() -> Unit)? = active?.let { profile ->
            {
                ProfileAvatar(profile.name, profile.avatarUrl, 42.dp, locked = false)
                Text(profile.name, Modifier.padding(start = 12.dp), style = MaterialTheme.typography.titleLarge)
            }
        }
        if (televisionMenu) {
            val preview = !desktopSidebar && expanded && focused && !state.switching && !open
            TvSidebarMenu(
                !settingsOverlay && (open || preview),
                {
                    restoringFocus = open
                    open = false
                    onTvMenuEntered(false)
                },
                entries, "nav.profile.menu", active?.name, preview = preview, dismissFocus = tvFocus, header = header, keepPreviewMounted = !desktopSidebar,
            )
        } else if (handheldMenu) {
            ItemMenu(open, { open = false }, entries, "nav.profile.menu", active?.name, header = header, translucent = true)
        } else {
            val density = LocalDensity.current
            val window = LocalWindowInfo.current.containerSize
            val bounds = if (LocalAppearance.current.tv) with(density) {
                val left = 68.dp.toPx()
                val top = 16.dp.toPx()
                Rect(left, top, minOf(left + 400.dp.toPx(), window.width - top), window.height - top)
            } else null
            CompositionLocalProvider(LocalSettingsPanelBounds provides bounds) {
                ItemMenu(open, { open = false }, entries, "nav.profile.menu", T.screens.switchProfile)
            }
        }
    }
    UserMenuNotices(app)
}

/**
 * The profile menu's notices: Log out's confirmation and its message. Shown by the profile button, and by Settings
 * where the window has no profile button (a phone's bar) for its own Log out row.
 */
@Composable
internal fun UserMenuNotices(app: AppSession) {
    val state by app.userMenu.state.collectAsState()
    if (state.switching) ProfileSwitchLoading("nav.profile.switching")
    state.confirm?.let { confirm ->
        ConfirmDialog(
            confirm.title,
            confirm.message,
            confirm.confirmLabel,
            onConfirm = app.userMenu::confirm,
            onCancel = app.userMenu::dismissConfirm,
            probe = "nav.profile.logout",
            modifier = Modifier.layoutProbe("nav.profile.logout", reportsFocus = false),
        )
    }
    state.message?.let { TimedToast(it, "nav.profile.message", app.userMenu::messageShown) }
}

private val AvatarSize = 40.dp
private val MarkSize = 20.dp

/** Room round the avatar inside the button's circle. */
private val AvatarInset = 4.dp

/** How far the offline mark reaches past the avatar's edge. */
private val MarkOverhang = 4.dp

/**
 * A line across the top of the screen while something needs the user: offline (the cloud mark and Reconnect, a
 * spinner's text while [reconnecting]), or a server refusing the account ([auth]: its message, with Sign in again for
 * an expired session). Its content keeps to the screens' edges ([com.edde746.plezy.ui.theme.PlezyDimens.screenPadding],
 * on TV the overscan-safe one). Screen readers speak it as it shows and as it changes. Harness names: `nav.sync`,
 * `offline.reconnect`, `auth.signInAgain`.
 */
@Composable
internal fun SyncLine(icon: ImageVector, text: String, modifier: Modifier = Modifier, action: (@Composable () -> Unit)? = null) {
    Surface(color = PlezyColors.SurfaceHigh, modifier = Modifier.fillMaxWidth().layoutProbe("nav.sync")) {
        Row(
            modifier.padding(horizontal = LocalPlezyDimens.current.screenPadding, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Icon(icon, contentDescription = null, modifier = Modifier.size(18.dp), tint = PlezyColors.Error)
            Text(
                text,
                Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite },
                style = MaterialTheme.typography.labelLarge,
                color = PlezyColors.Text,
            )
            action?.invoke()
        }
    }
}

/**
 * A [SyncLine]'s action: a quiet text button, on TV the primary's solid tint, as on the line's own surface a remote's
 * button at rest would read as more of the line's text.
 */
@Composable
private fun SyncLineAction(text: String, onClick: () -> Unit, probe: String) {
    PlezyButton(text, onClick, Modifier.layoutProbe(probe), style = if (LocalAppearance.current.tv) ButtonStyle.PRIMARY else ButtonStyle.TEXT)
}

/** [SyncLine] for being offline: Reconnect runs [onReconnect], which says Reconnecting while it runs. */
@Composable
internal fun OfflineLine(reconnecting: Boolean, onReconnect: () -> Unit, modifier: Modifier = Modifier) {
    SyncLine(PlezyIcons.CloudOff, if (reconnecting) T.watchTogether.reconnecting else T.downloads.syncRuleOffline, modifier) {
        if (!reconnecting) SyncLineAction(T.common.reconnect, onReconnect, "offline.reconnect")
    }
}

/**
 * [SyncLine] for servers refusing the account ([AuthErrorBannerUi]); an expired session offers Sign in again. Harness
 * names `app.authBanner`, `app.authBanner.signIn`.
 */
@Composable
internal fun AuthLine(banner: AuthErrorBannerUi, onSignInAgain: () -> Unit, modifier: Modifier = Modifier) {
    val text = listOfNotNull(banner.sessionExpired, banner.accessDenied).joinToString("\n")
    SyncLine(PlezyIcons.SyncProblem, text, modifier.layoutProbe("app.authBanner", reportsFocus = false)) {
        if (banner.signInAgain) SyncLineAction(T.connections.signInAgain, onSignInAgain, "app.authBanner.signIn")
    }
}
