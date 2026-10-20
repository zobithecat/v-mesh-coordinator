#!/bin/sh
# Expo PR #50569 (expo-modules-jsi): Swift 6.4 / Xcode 27.1 prints C++ type extensions in the
# generated .swiftinterface as "extension __ObjC::expo.__ObjC::CppError", which the shipped
# strip pattern ("__ObjC\.") misses, so every consumer fails with
# "cannot find type '__ObjC::expo' in scope". Re-applied on every npm install until the fix
# ships in a published expo-modules-jsi.
S=node_modules/expo-modules-jsi/apple/scripts/build-xcframework.sh
[ -f "$S" ] || exit 0
if grep -q "extension __ObjC(" "$S"; then exit 0; fi
sed -i '' "s|sed '/^extension __ObjC\\\\./,/^}/d;|sed -E '/^extension __ObjC(\\\\.\\|::)/,/^}/d;|" "$S"
grep -q "extension __ObjC(" "$S" && { echo "[patch] expo-modules-jsi strip pattern patched (PR #50569)"; find node_modules/expo-modules-jsi/apple/Products -name '.build-hash' -delete 2>/dev/null; } || echo "[patch] expo-modules-jsi: pattern not found — check whether the fix shipped" >&2
