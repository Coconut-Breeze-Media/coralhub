/**
 * Resources now open as a website-owned experience inside the app. The
 * previous login and premium-resources implementation is retained in
 * components/resources/LegacyResourcesScreen.tsx for potential future use.
 */
import { useCallback, useState } from 'react';
import { ActivityIndicator, Linking, Platform, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView, type WebViewNavigation } from 'react-native-webview';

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

/**
 * Displays the Resources website inside the app. This follows the former
 * Forgot Password WebView pattern: website navigations remain embedded while
 * non-website links are delegated to the operating system.
 */
export default function ResourcesScreen() {
  const [failed, setFailed] = useState(false);

  const onShouldStartLoadWithRequest = useCallback((request: WebViewNavigation) => {
    const target = request.url;

    if (target.startsWith('about:') || target.startsWith('data:') || target.startsWith('blob:')) {
      return true;
    }

    if (/^https?:\/\//i.test(target) && hostOf(target) === RESOURCES_HOST) {
      return true;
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
          source={{ uri: RESOURCES_URL }}
          sharedCookiesEnabled
          thirdPartyCookiesEnabled
          domStorageEnabled
          javaScriptEnabled
          setSupportMultipleWindows={false}
          onShouldStartLoadWithRequest={onShouldStartLoadWithRequest}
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
});
