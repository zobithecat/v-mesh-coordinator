import * as TaskManager from 'expo-task-manager';
import * as BackgroundTask from 'expo-background-task';
import { checkLostNodes } from './watchdog';

export const BG_TASK = 'vmesh-liveness-check';

// iOS BGTaskScheduler / Android WorkManager fallback. The OS runs this roughly every 15 min
// at best; it only matters when no BLE event has woken the app for a while.
export function registerBackgroundTask(): void {
  if (TaskManager.isTaskDefined(BG_TASK)) return;
  TaskManager.defineTask(BG_TASK, async () => {
    try {
      checkLostNodes();
      return BackgroundTask.BackgroundTaskResult.Success;
    } catch {
      return BackgroundTask.BackgroundTaskResult.Failed;
    }
  });
}

export async function scheduleBackgroundTask(): Promise<void> {
  try {
    const status = await BackgroundTask.getStatusAsync();
    if (status === BackgroundTask.BackgroundTaskStatus.Restricted) return;
    const registered = await TaskManager.isTaskRegisteredAsync(BG_TASK);
    if (!registered) await BackgroundTask.registerTaskAsync(BG_TASK, { minimumInterval: 15 });
  } catch { /* unsupported in this environment (e.g. simulator) */ }
}
