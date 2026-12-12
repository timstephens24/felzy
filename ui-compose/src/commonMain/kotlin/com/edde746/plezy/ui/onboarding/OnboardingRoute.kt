package com.edde746.plezy.ui.onboarding

import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import com.edde746.plezy.ui.components.LocalTvSettingsOverlay
import com.edde746.plezy.ui.settings.SettingsContainer
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import com.edde746.plezy.app.AppSession
import com.edde746.plezy.presentation.navigation.Route
import com.edde746.plezy.ui.settings.SettingsSplit

/**
 * The sign-in, profile and connection screens of [app], by [route]: each gets its store from [AppSession] (kept while
 * the route is on a stack), and draws nothing for a route that is on no stack. Back on a pushed one pops it. Opened from
 * Settings, they show beside its list on wide windows ([SettingsSplit]).
 */
@Composable
fun OnboardingRoute(app: AppSession, route: Route) {
    val stack by app.navigator.backStack.collectAsState()
    val connectionPage = route is Route.AddConnection || route is Route.AddPlexAccount || route is Route.AddMediaBrowser || route is Route.EditConnection || route is Route.BorrowConnection
    val settings = stack.firstOrNull() == Route.Settings || LocalTvSettingsOverlay.current
    if (settings && connectionPage || route is Route.ProfilePicker && !route.required) {
        SettingsContainer(app) { OnboardingContent(app, route) }
    } else OnboardingContent(app, route)
}

@Composable
private fun OnboardingContent(app: AppSession, route: Route) = SettingsSplit(app, route) {
    val navigator = app.navigator
    val back: () -> Unit = { navigator.back() }
    when (route) {
        Route.SignIn -> remember(route) { app.signIn(route) }?.let { SignInScreen(it) }
        is Route.ProfilePicker -> remember(route) { app.profilePicker(route) }?.let { ProfilePickerScreen(it) }
        Route.AddProfile -> remember(route) { app.addProfile(route) }?.let { AddProfileScreen(it, onBack = back) }
        is Route.ProfileDetail -> remember(route) { app.profileDetail(route) }?.let {
            ProfileDetailScreen(it, onBack = back, onGone = { navigator.pop(route) })
        }
        is Route.AddConnection -> remember(route) { app.addConnection(route) }?.let { (title, options) ->
            AddConnectionScreen(title, options, onOpen = navigator::navigate, onBack = back)
        }
        is Route.AddPlexAccount -> remember(route) { app.addPlexAccount(route) }?.let { AddPlexAccountScreen(it, onBack = back) }
        is Route.AddMediaBrowser -> remember(route) { app.addMediaBrowser(route) }?.let { AddMediaBrowserScreen(it, onBack = back) }
        is Route.EditConnection -> remember(route) { app.editConnection(route) }?.let { EditConnectionScreen(it, onBack = back) }
        is Route.BorrowConnection -> remember(route) { app.borrowConnection(route) }?.let { BorrowConnectionScreen(it, onBack = back) }
        else -> Unit
    }
}
