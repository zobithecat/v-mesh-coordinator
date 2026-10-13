// Expo config plugin: adopt the UIScene life cycle on iOS.
//
// iOS 27 terminates an app at launch (SIGTRAP in
// __UIApplicationEvaluateRuntimeIssueForNoSceneLifecycleAdoption) unless it declares a scene
// delegate. Expo 57 ships `ExpoAppSceneDelegate` for exactly this but its prebuild template
// (57.0.28) still generates the pre-scene AppDelegate, so this plugin does the three things
// the template does not: declare the scene manifest in Info.plist, add a SceneDelegate.swift
// to the target, and move React Native start-up out of didFinishLaunching (the scene delegate
// creates the window and starts RN into it).
const fs = require('fs');
const path = require('path');
const { withInfoPlist, withXcodeProject, withDangerousMod, IOSConfig } = require('@expo/config-plugins');

const SCENE_DELEGATE = `internal import Expo
import UIKit

/// Scene delegate (UIScene life cycle, required by iOS 27). Expo's base class creates the window,
/// starts React Native into it and re-feeds every scene event to the AppDelegate subscribers.
class SceneDelegate: ExpoAppSceneDelegate {}
`;

const START_BLOCK = /#if os\(iOS\) \|\| os\(tvOS\)\n\s*window = UIWindow\(frame: UIScreen\.main\.bounds\)\n\s*factory\.startReactNative\(\n\s*withModuleName: "main",\n\s*in: window,\n\s*launchOptions: launchOptions\)\n#endif\n/;

function patchAppDelegate(src) {
  let out = src;
  if (!out.includes('ExpoReactNativeFactoryProvider')) {
    out = out.replace('class AppDelegate: ExpoAppDelegate {', 'class AppDelegate: ExpoAppDelegate, ExpoReactNativeFactoryProvider {');
  }
  if (START_BLOCK.test(out)) {
    out = out.replace(START_BLOCK, '    // The window is created and React Native started by SceneDelegate (UIScene life cycle).\n');
  }
  if (!out.includes('ExpoReactNativeFactoryProvider') || START_BLOCK.test(out)) {
    throw new Error('withSceneLifecycle: AppDelegate.swift does not look like the Expo 57 template; update the plugin');
  }
  return out;
}

module.exports = function withSceneLifecycle(config) {
  config = withInfoPlist(config, (cfg) => {
    cfg.modResults.UIApplicationSceneManifest = {
      UIApplicationSupportsMultipleScenes: false,
      UISceneConfigurations: {
        UIWindowSceneSessionRoleApplication: [
          { UISceneConfigurationName: 'Default Configuration', UISceneDelegateClassName: '$(PRODUCT_MODULE_NAME).SceneDelegate' },
        ],
      },
    };
    return cfg;
  });
  config = withDangerousMod(config, ['ios', (cfg) => {
    const projectName = IOSConfig.XcodeUtils.getProjectName(cfg.modRequest.projectRoot);
    const dir = path.join(cfg.modRequest.platformProjectRoot, projectName);
    fs.writeFileSync(path.join(dir, 'SceneDelegate.swift'), SCENE_DELEGATE);
    const appDelegatePath = path.join(dir, 'AppDelegate.swift');
    fs.writeFileSync(appDelegatePath, patchAppDelegate(fs.readFileSync(appDelegatePath, 'utf8')));
    return cfg;
  }]);
  config = withXcodeProject(config, (cfg) => {
    const project = cfg.modResults;
    const projectName = IOSConfig.XcodeUtils.getProjectName(cfg.modRequest.projectRoot);
    const filepath = `${projectName}/SceneDelegate.swift`;
    if (!project.hasFile(filepath)) {
      IOSConfig.XcodeUtils.addBuildSourceFileToGroup({ filepath, groupName: projectName, project });
    }
    return cfg;
  });
  return config;
};
