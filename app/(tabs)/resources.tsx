import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

const RESOURCES_URL = 'https://www.thecoralreefresearchhub.com/app-login';

/** Explains the browser handoff before opening the website-owned Resources flow. */
export default function ResourcesScreen() {
  const openingRef = useRef(false);
  const [isOpening, setIsOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const openResources = useCallback(async () => {
    if (openingRef.current) return;
    openingRef.current = true;
    setIsOpening(true);
    setError(null);

    try {
      await Linking.openURL(RESOURCES_URL);
    } catch {
      setError('Could not open Resources. Please try again.');
    } finally {
      openingRef.current = false;
      setIsOpening(false);
    }
  }, []);

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.container}>
      <View style={styles.iconCircle} accessible={false}>
        <Ionicons name="library-outline" size={40} color="#0077b6" />
      </View>
      <Text style={styles.title}>Open Resources</Text>
      <Text style={styles.message}>
        Resources are hosted on The Coral Reef Research Hub website. You’ll continue in your browser
        and may be asked to sign in.
      </Text>

      <Pressable
        onPress={() => void openResources()}
        disabled={isOpening}
        accessibilityRole="button"
        accessibilityLabel="Continue to Resources in browser"
        accessibilityState={{ disabled: isOpening, busy: isOpening }}
        style={({ pressed }) => [styles.primaryButton, (pressed || isOpening) && styles.pressed]}
      >
        {isOpening ? (
          <ActivityIndicator color="#fff" />
        ) : (
          <Ionicons name="open-outline" size={20} color="#fff" />
        )}
        <Text style={styles.primaryButtonText}>
          {isOpening ? 'Opening…' : error ? 'Try again' : 'Continue to Resources'}
        </Text>
      </Pressable>

      {error ? (
        <Text style={styles.error} accessibilityRole="alert" accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#fff' },
  container: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingVertical: 32,
    backgroundColor: '#fff',
  },
  iconCircle: {
    width: 80,
    height: 80,
    borderRadius: 40,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#e0f2fe',
  },
  title: {
    marginTop: 20,
    color: '#002f6c',
    fontSize: 24,
    fontWeight: '800',
    textAlign: 'center',
  },
  message: {
    maxWidth: 440,
    marginTop: 10,
    color: '#6b7280',
    fontSize: 16,
    lineHeight: 23,
    textAlign: 'center',
  },
  primaryButton: {
    width: '100%',
    maxWidth: 440,
    minHeight: 48,
    marginTop: 24,
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: '#0077b6',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryButtonText: { color: '#fff', fontSize: 16, fontWeight: '700', textAlign: 'center' },
  error: { maxWidth: 440, marginTop: 12, color: '#b91c1c', textAlign: 'center' },
  pressed: { opacity: 0.75 },
});
