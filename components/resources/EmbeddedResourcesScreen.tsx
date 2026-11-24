/**
 * Resources now open as a website-owned experience inside the app. The
 * previous login and premium-resources implementation is retained in
 * components/resources/LegacyResourcesScreen.tsx for potential future use.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView, type WebViewNavigation } from 'react-native-webview';
import BackButton from '../BackButton';
import { ROUTES } from '../../constants/navigation';

const PRIMARY = '#0077b6';
const RESOURCES_URL = 'https://www.thecoralreefresearchhub.com/resources-menu-app/';

function hostOf(url: string): string {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return '';
  }
}

const RESOURCES_HOST = hostOf(RESOURCES_URL);
// The Resources page loads reCAPTCHA from these hosts. They must remain in
// the embedded browser or iOS opens a Safari sheet during the initial load.
const RECAPTCHA_HOSTS = new Set([
  'google.com',
  'www.google.com',
  'recaptcha.net',
  'www.recaptcha.net',
]);

/**
 * Displays the Resources website inside the app. This follows the former
 * Forgot Password WebView pattern: website navigations remain embedded while
 * non-website links are delegated to the operating system.
 */
export default function EmbeddedResourcesScreen() {
  const navigation = useNavigation();
  const webViewRef = useRef<WebView>(null);
  const [failed, setFailed] = useState(false);
  const [canGoBack, setCanGoBack] = useState(false);

  const goBackInResources = useCallback(() => {
    webViewRef.current?.goBack();
  }, []);

  // The header back button should walk the website history before returning
  // to the app. This is especially important on Android, where the native
  // WebView does not provide iOS's edge-swipe navigation gesture.
  useEffect(() => {
    navigation.setOptions({
      headerLeft: canGoBack
        ? () => (
            <Pressable
              onPress={goBackInResources}
              hitSlop={10}
              style={styles.headerBackButton}
              accessibilityRole="button"
              accessibilityLabel="Go back in Resources"
            >
              <Ionicons name="chevron-back" size={24} color="#111827" />
            </Pressable>
          )
        : () => <BackButton fallbackRoute={ROUTES.COMMUNITY} />,
    });
  }, [canGoBack, goBackInResources, navigation]);

  const onShouldStartLoadWithRequest = useCallback((request: WebViewNavigation) => {
    const target = request.url;

    if (target.startsWith('about:') || target.startsWith('data:') || target.startsWith('blob:')) {
      return true;
    }

    if (/^https?:\/\//i.test(target)) {
      const host = hostOf(target);
      if (host === RESOURCES_HOST || RECAPTCHA_HOSTS.has(host)) {
        return true;
      }
    }

    Linking.openURL(target).catch(() => {});
    return false;
  }, []);

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      {failed ? (
        <View style={styles.centered}>
          <Text style={styles.errorText}>We couldn’t open the Resources page.</Text>
        </View>
      ) : (
        <WebView
          ref={webViewRef}
          source={{ uri: RESOURCES_URL }}
          sharedCookiesEnabled
          thirdPartyCookiesEnabled
          domStorageEnabled
          javaScriptEnabled
          setSupportMultipleWindows={false}
          onShouldStartLoadWithRequest={onShouldStartLoadWithRequest}
          onNavigationStateChange={(state) => setCanGoBack(state.canGoBack)}
          onError={() => setFailed(true)}
          startInLoadingState
          renderLoading={() => (
            <View style={styles.centered}>
              <ActivityIndicator color={PRIMARY} />
            </View>
          )}
          allowsBackForwardNavigationGestures={Platform.OS === 'ios'}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#fff' },
  centered: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#fff',
    paddingHorizontal: 24,
  },
  errorText: { color: '#b91c1c', textAlign: 'center' },
  headerBackButton: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
