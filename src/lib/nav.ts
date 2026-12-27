import { router } from 'expo-router';
import { Keyboard, TextInput } from 'react-native';

/**
 * Close a form after saving. Android can crash ("parameter must be a descendant of
 * this view") if a screen is removed while one of its inputs is still focused with
 * the keyboard up, so blur and dismiss first, then navigate on the next frame.
 */
function blurFocused() {
  try {
    const state = (TextInput as unknown as { State?: { currentlyFocusedInput?: () => { blur?: () => void } | null } }).State;
    state?.currentlyFocusedInput?.()?.blur?.();
  } catch {
    // not available on every platform (e.g. web); dismissing the keyboard is enough there
  }
  Keyboard.dismiss();
}

export function closeScreen() {
  blurFocused();
  setTimeout(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }, 60);
}

/** Same protection for replacing the current screen with another. */
export function replaceScreen(path: string) {
  blurFocused();
  setTimeout(() => router.replace(path as never), 60);
}
