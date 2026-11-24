/**
 * Resources are maintained on the Coral Reef Research Hub website. The
 * previous embedded implementation is retained in
 * components/resources/EmbeddedResourcesScreen.tsx for possible future use.
 */
import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';

const RESOURCES_URL = 'https://www.thecoralreefresearchhub.com/resources-menu-app/';

/** Opens the website in the device browser rather than an in-app WebView. */
export default function ResourcesScreen() {
  const lastOpenAt = useRef(0);
  const [isOpening, setIsOpening] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const openResources = useCallback(() => {
    // The initial tab press also focuses this screen. Ignore that duplicate
    // event so iOS receives one browser-open request.
    if (Date.now() - lastOpenAt.current < 750) return;
    lastOpenAt.current = Date.now();
    setError(null);
    setIsOpening(true);

    Linking.openURL(RESOURCES_URL)
      .then(() => setIsOpening(false))
      .catch(() => {
        setIsOpening(false);
        setError('Could not open Resources. Please try again.');
      });
  }, []);

  useFocusEffect(
    useCallback(() => {
      openResources();
    }, [openResources])
  );

  return (
    <View style={styles.container}>
      {isOpening ? <ActivityIndicator color="#0077b6" /> : null}
      <Text style={styles.message}>
        {isOpening ? 'Opening Resources in your browser…' : 'Resources are open in your browser.'}
      </Text>
      {!isOpening && !error ? (
        <Pressable
          onPress={openResources}
          style={({ pressed }) => [styles.retryButton, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel="Open Resources in browser"
        >
          <Text style={styles.retryText}>Open Resources</Text>
        </Pressable>
      ) : null}
      {error ? (
        <>
          <Text style={styles.error}>{error}</Text>
          <Pressable
            onPress={openResources}
            style={({ pressed }) => [styles.retryButton, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel="Open Resources in browser"
          >
            <Text style={styles.retryText}>Try again</Text>
          </Pressable>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    backgroundColor: '#fff',
  },
  message: { marginTop: 12, color: '#6b7280', textAlign: 'center' },
  error: { marginTop: 12, color: '#b91c1c', textAlign: 'center' },
  retryButton: { marginTop: 12, paddingHorizontal: 16, paddingVertical: 8 },
  retryText: { color: '#0077b6', fontWeight: '700' },
  pressed: { opacity: 0.7 },
});
