SplitCamp - share costs with friends (offline PWA)

HOW TO INSTALL ON ANDROID
1. Put this whole folder on any HTTPS web host (needed once so Chrome allows install):
   - Netlify Drop: go to app.netlify.com/drop, drag this folder in. Free, takes 30 seconds.
   - or GitHub Pages / Cloudflare Pages / Vercel (static site, no build step).
2. Open the site URL in Chrome on your phone.
3. Tap the "Install" banner in the app, or Chrome menu (three dots) > "Install app" / "Add to Home screen".
4. After the first load it works with no internet at all. Data is stored on the phone.

NOTES
- Data lives only on the phone (inside the installed app). Use "Export backup" from the home screen menu
  (three dots) now and then, and to move data to a new phone.
- Don't clear Chrome "site data" for this site - that deletes your events.
- To run the logic tests: node test.js
