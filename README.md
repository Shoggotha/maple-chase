# Maple Chase lidar viewer

A 3D viewer of the Maple Chase property in Windham, Vermont, built from the 2023 Vermont lidar survey (35 cm bare earth and surface models), with the trail map drawn over the ground.

Open the site, drag to look around, use two fingers to slide the land, pinch to move in, and double-tap a spot to fly there. Three icons along the bottom open slim strips at the side: Ground (the ground picture, height above the ground, hill stretch), Key (turn each trail and map feature on or off) and Places (viewpoints and buildings, with a circle-around view).

The weather button under the title shows the current conditions and the snow on the ground, and draws both on the map: sun, cloud, rain, falling snow, fog, night, and snow cover raised to its real depth, with a marked snow stake in the yard. The switch "Show weather on map" is under Map, and starts off. `weather.js` fetches the readings (Open-Meteo, with the National Weather Service as a backup, and NOAA's national snow analysis; all free, no keys). To see other weather, add a sample to the address: `?weather=snow&depth=14&hour=15`, with `sun`, `partly`, `cloud`, `fog`, `drizzle`, `rain`, `downpour`, `snow`, `blizzard` or `storm`.

Data: Vermont Center for Geographic Information (lidar, land cover, aerial imagery); USDA NAIP 2025 summer imagery (public domain). three.js 0.147 (MIT) is included in `vendor/`.
