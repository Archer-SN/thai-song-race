Drop your Tattoo Colour audio files (.mp3, .m4a, .flac, .ogg, .wav, .opus) into this folder!

How automatic matching works:
1. Open the Admin UI at http://localhost:3000/admin (password from ADMIN_PASSWORD in .env, default: changeme).
2. Either upload songs directly through the Admin UI, OR place files in this folder and click "Rescan Library".
3. Filenames matching a pre-seeded Tattoo Colour song's Thai title, English title, or alias
   (for example: "ฟ้า.mp3", "Fah.mp3", "Kha Moo.mp3", "ขาหมู.flac", "Cinderella.m4a", "รักแรกพบ.mp3")
   automatically link to that song's metadata, album, year, and search aliases!
4. Any new file that doesn't match a pre-seeded title is automatically added as a new playable song.
5. Want to add another Thai band? Create a subfolder like library/polycat/ or add the band in the Admin UI.
