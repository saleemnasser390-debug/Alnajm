import re

p = 'android/app/src/main/AndroidManifest.xml'
s = open(p, encoding='utf-8').read()

# الصلاحيات + السماح بالاتصال المحلي (خادم الأصول الداخلي)
pk = '<package android:name="com.whatsapp"/>\n        <package android:name="com.whatsapp.w4b"/>'
if '<queries>' in s:
    s = s.replace('<queries>', '<queries>\n        ' + pk, 1)
    s = s.replace('<application', '<uses-permission android:name="android.permission.INTERNET"/>\n    <application android:usesCleartextTraffic="true"', 1)
else:
    s = s.replace('<application', '<uses-permission android:name="android.permission.INTERNET"/>\n    <queries>\n        ' + pk + '\n    </queries>\n    <application android:usesCleartextTraffic="true"', 1)
s = re.sub(r'android:label="[^"]*"', 'android:label="نجم الجملة"', s, count=1)

# مزوّد الملفات لمشاركة صور المستندات مع واتساب
provider = ('<provider android:name=".NajmFileProvider" android:authorities="${applicationId}.najmfiles" '
            'android:exported="false" android:grantUriPermissions="true">'
            '<meta-data android:name="android.support.FILE_PROVIDER_PATHS" android:resource="@xml/file_paths"/>'
            '</provider>\n    </application>')
assert '</application>' in s
s = s.replace('</application>', provider, 1)
open(p, 'w', encoding='utf-8').write(s)
print(s)
