# Blur for Windows

شغّل app\Blur.exe مع إبقاء ملفات app معًا. يتطلب ويندوز 10 إصدار 2004 أو أحدث بنظام x64 ووجود Edge WebView2 و.NET Framework 4.8.

اضغط «بدء التمويه» ثم صغّر النافذة. انقر مرتين على الأيقونة بجوار الساعة لفتحها. استخدم Ctrl + Alt + B للتبديل إذا ظهر الاختصار في النافذة. إغلاق النافذة ينهي البرنامج.

يحلل لقطات من الشاشات بالتتابع في الذاكرة. يستخدم نماذج Human وNSFWJS المحلية. تُحفظ الإعدادات في ملف تعريف WebView2 المحلي. يتنبأ النموذج بنوع الوجه وقد يخطئ. خيار المحتوى الحساس يحلل الشاشة كاملة وقد يغطيها بالكامل، ويمكن إيقافه بالاختصار. قد لا يعمل الالتقاط مع المحتوى المحمي أو الألعاب بملء الشاشة الحصري. لا يمنع ظهور المحتوى قبل اكتشافه.

## Build

Run build.ps1 from PowerShell. The script downloads checksum-verified WebView2 libraries and Human face models and adapts the repository detector for offline loading. The original extension files stay unchanged. See ../LICENSE.

Run app\Blur.exe --test from the source tree for a three-frame display test. This briefly shows the project's demo image full screen, processes live screen captures and writes a result to test.log.

## إعدادات الشاشة

القيم الأولية هي تمويه 50% مع تدرج رمادي وحساسية 100%، وتمويه وجوه النساء في الصور والفيديو. يطبق خيار اللون الثابت مستطيلاً أسود. يؤثر نطاق التمويه على الوجوه، أما كشف المحتوى الحساس فيطبق على الشاشة بأكملها. كل شاشة تُفحص بصورة منفصلة.

عند اختيار نوع وسائط واحد يقدّر البرنامج الحركة بمقارنة اللقطات المتتالية، ويفحص أول لقطة من النوعين. قد يصنف التمرير كفيديو والفيديو المتوقف كصورة. التغطية الأولية سوداء وتستمر حتى أول نتيجة لكل شاشة عند بدء التشغيل فقط. إذا غطت الطبقة الشاشة استخدم Ctrl + Alt + B أو أعد فتح نافذة التطبيق من جوار الساعة.

## Windows preview 0.2.0

Faces are checked in overlapping screen regions to improve detection of small and side-facing faces. The blur follows the face more closely and holds its position during brief detection gaps. Media filtering uses recent motion when only images or only videos are selected.

Enable **Start blurring when I sign in** to start in the notification area with your saved settings. This option is off by default. If you move the extracted folder, enable the option again from the new location.
