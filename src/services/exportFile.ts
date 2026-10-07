import { Share } from 'react-native';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

/** Write text to the cache dir and hand it to the OS share sheet (AirDrop, 파일에 저장, 메일…). */
export async function shareTextFile(name: string, text: string, mimeType = 'text/csv'): Promise<void> {
  try {
    const f = new File(Paths.cache, name);
    if (f.exists) f.delete();
    f.create();
    f.write(text);
    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(f.uri, { mimeType, dialogTitle: name, UTI: 'public.comma-separated-values-text' });
      return;
    }
  } catch { /* fall through to a plain text share */ }
  await Share.share({ message: text, title: name });
}
