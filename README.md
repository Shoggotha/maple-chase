# Maple Chase lidar viewer

A 3D viewer of the Maple Chase property in Windham, Vermont, built from the 2023 Vermont lidar survey (35 cm bare earth and surface models), with the trail map drawn over the ground.

Open the site, drag to look around, use two fingers to slide the land, pinch to move in, and double-tap a spot to fly there. Three icons along the bottom open slim strips at the side: Ground (the ground picture, height above the ground, hill stretch), Key (turn each trail and map feature on or off) and Places (viewpoints and buildings, with a circle-around view).

On a phone, the phone button at the upper right (also under Places) turns the view as the phone turns and tilts. It stands you at eye level: at your GPS position with "Where I am", at a spot you double-tap, or along a trail walk. The compass sets the direction, corrected from magnetic to map north; dragging sideways lines it up by hand, and tapping the compass goes back to the phone's own direction. Motion and position stay in the page.

The weather button under the title shows the current conditions and the snow on the ground, and draws both on the map: sun, cloud, rain, falling snow, fog, night, and snow cover raised to its real depth, with a marked snow stake in the yard. The switch "Show weather on map" is under Map, and starts off. `weather.js` fetches the readings (Open-Meteo, with the National Weather Service as a backup, and NOAA's national snow analysis; all free, no keys). To see other weather, add a sample to the address: `?weather=snow&depth=14&hour=15`, with `sun`, `partly`, `cloud`, `fog`, `drizzle`, `rain`, `downpour`, `snow`, `blizzard` or `storm`.

"Request a change or addition", under the i button, saves a visitor's request as a row in the owner's private Google Sheet. `requests/Code.gs` is the script behind the sheet that receives it; its web app address goes in `REQUEST_URL` at the top of `viewer.js`, and the button is left out while that is empty. The page can only add requests. It can't read them. A Claude scheduled task checks the sheet on a schedule and builds new requests. The script can also signal that task at once, at most once an hour and six times a day, when the task's address and token are in the script's own settings.

Data: Vermont Center for Geographic Information (lidar, land cover, aerial imagery); USDA NAIP 2025 summer imagery (public domain). three.js 0.147 (MIT) is included in `vendor/`.
