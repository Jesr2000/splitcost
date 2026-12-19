#!/usr/bin/env python3
"""Tweaks applied to the freshly generated Capacitor Android project (run from the repo root).
- keyboard pushes the page up instead of covering inputs (adjustResize)
- opt out of Android 15's forced edge-to-edge so the status/navigation bars keep their own colours
- green status bar
Fails loudly if something it expects is missing, so a Capacitor update can't silently drop a fix."""
import re, pathlib, sys

root = pathlib.Path('android/app/src/main')

# 1. manifest: soft keyboard resizes the page
mf = root / 'AndroidManifest.xml'
t = mf.read_text()
if 'windowSoftInputMode' not in t:
    t2 = t.replace('android:name=".MainActivity"', 'android:name=".MainActivity"\n            android:windowSoftInputMode="adjustResize"', 1)
    assert t2 != t, 'MainActivity not found in manifest'
    mf.write_text(t2)

# 2. brand status bar colour on the theme the app runs with (older Android versions)
st = root / 'res/values/styles.xml'
t = st.read_text()
marker = '<item name="android:background">@null</item>'
assert marker in t, 'AppTheme.NoActionBar not found in styles.xml'
if 'statusBarColor' not in t:
    t = t.replace(marker, marker + '\n        <item name="android:statusBarColor">#2F6F4E</item>\n        <item name="android:windowLightStatusBar">false</item>', 1)
    st.write_text(t)

# 3. Android 15+: keep normal (non edge-to-edge) window so bars and keyboard behave
v35 = root / 'res/values-v35'
v35.mkdir(exist_ok=True)
(v35 / 'styles.xml').write_text('''<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="AppTheme.NoActionBar" parent="Theme.AppCompat.DayNight.NoActionBar">
        <item name="windowActionBar">false</item>
        <item name="windowNoTitle">true</item>
        <item name="android:background">@null</item>
        <item name="android:statusBarColor">#2F6F4E</item>
        <item name="android:windowLightStatusBar">false</item>
        <item name="android:windowOptOutEdgeToEdgeEnforcement">true</item>
    </style>
</resources>
''')
# 4. sign with the committed key so every build has the same certificate (updates install over old versions)
gr = pathlib.Path('android/app/build.gradle')
g = gr.read_text()
if 'signingConfigs' not in g:
    marker = '    buildTypes {'
    assert marker in g, 'buildTypes not found in app/build.gradle'
    g = g.replace(marker, """    signingConfigs {
        debug {
            storeFile file('../../debug.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
            storeType 'pkcs12'
        }
    }
""" + marker, 1)
    gr.write_text(g)
print('android patched')
