# Third-party notices

## 3D character (public/models/)

`public/models/athlete.glb` is **Male_LongSleeve** by **Quaternius** (https://quaternius.com) from the
*Animated Men Characters* pack (Feb 2019), released under **CC0 1.0 Universal** (public domain dedication,
https://creativecommons.org/publicdomain/zero/1.0/). No attribution is required; we credit the author anyway.

Source: https://github.com/beep2bleep/FreeAssetsByKenneyNLandQuaternius
(`FreeModels by Quaternius[Patreon]/Characters and Animals/Animated Men Characters - Feb 2019/`), whose
`License.txt` from Quaternius states CC0 1.0 Universal. The file is the same processed copy used by Homeward
Flock (`/home/claude/homeward-flock/public/models/shepherd.glb`): converted to glTF with three.js, unused clips
removed, vertices quantized and compressed with EXT_meshopt_compression.

In the game its five materials are merged into one mesh with vertex colours (race suit, skin) and it is posed
procedurally in code (skiing stride, tuck, prone and standing shooting, cheering spectators); none of the file's
own animation clips are played. Skis, poles, rifle, hat and goggles are built in code.

## Libraries

- three.js (MIT), including its GLTFLoader, SkeletonUtils, BufferGeometryUtils and the meshoptimizer decoder (MIT) shipped with it.

## Font (public/fonts/)

`BarlowCondensed-ExtraBoldItalic.woff2` and `BarlowCondensed-SemiBold.woff2` are **Barlow Condensed** by The
Barlow Project Authors (https://github.com/jpt/barlow), from the google/fonts repository, licensed under the
**SIL Open Font License 1.1** (`public/fonts/OFL-BarlowCondensed.txt`). Subset to Latin and Czech characters
and converted to WOFF2 with fontTools; the font name is unchanged (allowed by the OFL for unmodified glyphs).
