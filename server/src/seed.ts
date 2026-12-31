import fs from 'node:fs';
import path from 'node:path';
import type { CatalogDB } from './db.js';
import { detectLeadingSilenceEnd } from './audio.js';

interface SeedSongMeta {
  titleTh: string;
  titleEn: string;
  aliases: string[];
  album: string;
  releaseYear: number;
}

export const TATTOO_COLOUR_DISCOGRAPHY: SeedSongMeta[] = [
  // Hong Ser (2006)
  { titleTh: 'ฟ้า', titleEn: 'Fah', aliases: ['Faa', 'Sky', 'Far'], album: 'Hong Ser', releaseYear: 2006 },
  { titleTh: 'ฝากที', titleEn: 'Fak Tee', aliases: ['Fak Ti', 'Fark Tee'], album: 'Hong Ser', releaseYear: 2006 },
  { titleTh: 'เกาะร้าง ห่างรัก', titleEn: 'Koh Rang Hang Rak', aliases: ['Koh Rang', 'เกาะร้างห่างรัก'], album: 'Hong Ser', releaseYear: 2006 },
  { titleTh: 'รอยจูบ', titleEn: 'Roi Joob', aliases: ['Roy Joob', 'Kiss Mark'], album: 'Hong Ser', releaseYear: 2006 },
  { titleTh: 'One Night Stand', titleEn: 'One Night Stand', aliases: ['วันไนท์สแตนด์'], album: 'Hong Ser', releaseYear: 2006 },
  { titleTh: 'โอกาสสุดท้าย', titleEn: 'Okas Sudtai', aliases: ['Oh Kard Sud Tai', 'Last Chance'], album: 'Hong Ser', releaseYear: 2006 },

  // Chut Tee 8 Jong Phroh (2008)
  { titleTh: 'ขาหมู', titleEn: 'Kha Moo', aliases: ['Ka Moo', 'Khamoo', 'Pork Leg'], album: 'ชุดที่ 8 จงเพราะ', releaseYear: 2008 },
  { titleTh: 'โกหก', titleEn: 'Gohok', aliases: ['Kohok', 'Ko Hok', 'Liar'], album: 'ชุดที่ 8 จงเพราะ', releaseYear: 2008 },
  { titleTh: 'จำทำไม', titleEn: 'Jam Tammai', aliases: ['Jum Tum Mai', 'Jamtammai'], album: 'ชุดที่ 8 จงเพราะ', releaseYear: 2008 },
  { titleTh: 'ซินเดอเรลล่า', titleEn: 'Cinderella', aliases: ['Sinderella'], album: 'ชุดที่ 8 จงเพราะ', releaseYear: 2008 },
  { titleTh: 'ฉันรักเธอ', titleEn: 'Chan Rak Thoe', aliases: ['Chun Ruk Tur', 'I Love You'], album: 'ชุดที่ 8 จงเพราะ', releaseYear: 2008 },
  { titleTh: 'เปิดเพลงไหน เปิดเมื่อไหร่ ก็ยังสวยงาม', titleEn: 'Poed Pleng Nai', aliases: ['เปิดเพลงไหน', 'Perd Pleng Nai'], album: 'ชุดที่ 8 จงเพราะ', releaseYear: 2008 },
  { titleTh: 'นกน้อย', titleEn: 'Nok Noi', aliases: ['Nok Noy', 'Little Bird'], album: 'ชุดที่ 8 จงเพราะ', releaseYear: 2008 },

  // Trong Naeo Nee (2010)
  { titleTh: 'รักแรกพบ', titleEn: 'Rak Raek Phob', aliases: ['Ruk Raek Pob', 'Love at First Sight', 'รักแรกพบ'], album: 'ตรงแนวนี้', releaseYear: 2010 },
  { titleTh: 'เธอไม่อาจเอารักไปจากหัวใจ', titleEn: 'Thoe Mai Aat Ao Rak Pai Jak Huajai', aliases: ['Tur Mai Art Ao Ruk', 'เธอไม่อาจเอารัก'], album: 'ตรงแนวนี้', releaseYear: 2010 },
  { titleTh: 'แค่นั้นจริง ๆ', titleEn: 'Khae Nan Jing Jing', aliases: ['แค่นั้นจริงๆ', 'Kae Nun Jing Jing'], album: 'ตรงแนวนี้', releaseYear: 2010 },
  { titleTh: 'ลับสุดยอด', titleEn: 'Lab Sud Yod', aliases: ['Lub Sud Yod', 'Top Secret'], album: 'ตรงแนวนี้', releaseYear: 2010 },
  { titleTh: 'เรือสำราญ', titleEn: 'Ruea Samran', aliases: ['Rua Sumran', 'Cruise Ship'], album: 'ตรงแนวนี้', releaseYear: 2010 },
  { titleTh: 'คนสวย', titleEn: 'Kon Suay', aliases: ['Khon Suay', 'Beautiful'], album: 'ตรงแนวนี้', releaseYear: 2010 },

  // Pop Dad (2014)
  { titleTh: 'เธอต้องมีฉัน', titleEn: 'Thoe Tong Mee Chan', aliases: ['Tur Tong Mee Chun'], album: 'Pop Dad', releaseYear: 2014 },
  { titleTh: 'ซ่อนหา', titleEn: 'Son Ha', aliases: ['Sorn Ha', 'Hide and Seek'], album: 'Pop Dad', releaseYear: 2014 },
  { titleTh: 'อยากรู้...เสมอมา', titleEn: 'Yak Roo Samoe Ma', aliases: ['อยากรู้เสมอมา', 'Yark Roo Samer Ma'], album: 'Pop Dad', releaseYear: 2014 },
  { titleTh: 'คืนนี้สบาย', titleEn: 'Khuen Nee Sabai', aliases: ['Kuen Nee Sabai'], album: 'Pop Dad', releaseYear: 2014 },
  { titleTh: 'เจ็บแล้วไม่จำ', titleEn: 'Jeb Laeo Mai Jam', aliases: ['Jeb Laew Mai Jum'], album: 'Pop Dad', releaseYear: 2014 },

  // Sat Jing (2017)
  { titleTh: 'เผด็จเกิร์ล', titleEn: 'Phadet Girl', aliases: ['Padet Girl', 'Dictator Girl'], album: 'สัตว์จริง', releaseYear: 2017 },
  { titleTh: 'รถไฟ', titleEn: 'Rot Fai', aliases: ['Rod Fai', 'Train'], album: 'สัตว์จริง', releaseYear: 2017 },
  { titleTh: 'ยังอีก', titleEn: 'Yang Eek', aliases: ['Yung Eek'], album: 'สัตว์จริง', releaseYear: 2017 },
  { titleTh: 'นอนน้อย', titleEn: 'Non Noi', aliases: ['Norn Noi'], album: 'สัตว์จริง', releaseYear: 2017 },
  { titleTh: 'หลับลึก', titleEn: 'Lab Luek', aliases: ['Lub Luek', 'Deep Sleep'], album: 'สัตว์จริง', releaseYear: 2017 },

  // Ruean Phae Chut Tee 6 (2022)
  { titleTh: 'ร้อนของ', titleEn: 'Ron Khong', aliases: ['Rorn Kong'], album: 'เรือนแพ ชุดที่ 6', releaseYear: 2022 },
  { titleTh: 'SuperCarCare', titleEn: 'SuperCarCare', aliases: ['ซูเปอร์คาร์แคร์', 'Super Car Care'], album: 'เรือนแพ ชุดที่ 6', releaseYear: 2022 },
  { titleTh: 'ใจเกเร', titleEn: 'Jai Ge-Re', aliases: ['Jai Gere', 'ใจเกเร'], album: 'เรือนแพ ชุดที่ 6', releaseYear: 2022 },
  { titleTh: 'อย่าอยู่เลย', titleEn: 'Ya Yoo Loei', aliases: ['Yaa Yoo Loey'], album: 'เรือนแพ ชุดที่ 6', releaseYear: 2022 },
  { titleTh: 'แล้วแต่แม่คุณ', titleEn: 'Laeo Tae Mae Khun', aliases: ['Laew Tae Mae Khun'], album: 'เรือนแพ ชุดที่ 6', releaseYear: 2022 },
];

interface DemoSynthSpec {
  filename: string;
  titleTh: string;
  titleEn: string;
  aliases: string[];
  bpm: number;
  notesHz: number[];
  bassHz: number[];
  waveform: 'sine' | 'saw' | 'square' | 'triangle';
}

const DEMO_SYNTH_TRACKS: DemoSynthSpec[] = [
  {
    filename: 'demo-indie-sunrise.wav',
    titleTh: '[เดโม่] รุ่งอรุณอินดี้',
    titleEn: '[Demo] Indie Sunrise',
    aliases: ['demo 1', 'sunrise', 'indie'],
    bpm: 124,
    notesHz: [523.25, 659.25, 783.99, 659.25, 587.33, 698.46, 880.0, 783.99],
    bassHz: [130.81, 130.81, 146.83, 196.0],
    waveform: 'triangle',
  },
  {
    filename: 'demo-bangkok-groove.wav',
    titleTh: '[เดโม่] ฟังกี้บางกอก',
    titleEn: '[Demo] Bangkok Funk Groove',
    aliases: ['demo 2', 'bangkok', 'funk', 'groove'],
    bpm: 112,
    notesHz: [329.63, 392.0, 440.0, 493.88, 440.0, 392.0, 329.63, 293.66],
    bassHz: [82.41, 98.0, 110.0, 123.47],
    waveform: 'saw',
  },
  {
    filename: 'demo-midnight-vinyl.wav',
    titleTh: '[เดโม่] แผ่นเสียงเที่ยงคืน',
    titleEn: '[Demo] Midnight Vinyl',
    aliases: ['demo 3', 'midnight', 'vinyl'],
    bpm: 96,
    notesHz: [440.0, 523.25, 659.25, 587.33, 493.88, 392.0, 440.0, 329.63],
    bassHz: [110.0, 87.31, 98.0, 82.41],
    waveform: 'sine',
  },
  {
    filename: 'demo-neon-arcade.wav',
    titleTh: '[เดโม่] นีออนอาร์เคด',
    titleEn: '[Demo] Neon Arcade Riff',
    aliases: ['demo 4', 'neon', 'arcade'],
    bpm: 140,
    notesHz: [587.33, 587.33, 880.0, 783.99, 698.46, 659.25, 587.33, 523.25],
    bassHz: [146.83, 146.83, 116.54, 130.81],
    waveform: 'square',
  },
  {
    filename: 'demo-rainy-rooftop.wav',
    titleTh: '[เดโม่] ดาดฟ้าวันฝนพรำ',
    titleEn: '[Demo] Rainy Rooftop',
    aliases: ['demo 5', 'rainy', 'rooftop'],
    bpm: 104,
    notesHz: [392.0, 493.88, 587.33, 783.99, 659.25, 587.33, 493.88, 440.0],
    bassHz: [98.0, 123.47, 130.81, 146.83],
    waveform: 'triangle',
  },
  {
    filename: 'demo-stage-encore.wav',
    titleTh: '[เดโม่] อังกอร์หน้าเวที',
    titleEn: '[Demo] Stage Encore',
    aliases: ['demo 6', 'encore', 'stage'],
    bpm: 132,
    notesHz: [659.25, 783.99, 880.0, 987.77, 880.0, 783.99, 659.25, 587.33],
    bassHz: [164.81, 130.81, 146.83, 196.0],
    waveform: 'saw',
  },
];

function sampleOsc(phase: number, wave: DemoSynthSpec['waveform']): number {
  const p = phase - Math.floor(phase);
  switch (wave) {
    case 'sine':
      return Math.sin(2 * Math.PI * p);
    case 'square':
      return p < 0.5 ? 0.7 : -0.7;
    case 'saw':
      return 2 * p - 1;
    case 'triangle':
      return 4 * Math.abs(p - 0.5) - 1;
  }
}

/** Synthesize a clean, distinctive 16-second stereo WAV file with zero external dependencies. */
function writeSyntheticWav(filePath: string, spec: DemoSynthSpec, durationSec = 16): void {
  const sampleRate = 44100;
  const numChannels = 2;
  const bitsPerSample = 16;
  const totalSamples = Math.floor(sampleRate * durationSec);
  const dataSize = totalSamples * numChannels * (bitsPerSample / 8);
  const buffer = Buffer.alloc(44 + dataSize);

  // RIFF/WAVE header
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(numChannels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * numChannels * (bitsPerSample / 8), 28);
  buffer.writeUInt16LE(numChannels * (bitsPerSample / 8), 32);
  buffer.writeUInt16LE(bitsPerSample, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);

  const beatDur = 60 / spec.bpm;
  const stepDur = beatDur / 2; // eighth notes

  let offset = 44;
  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    const stepIdx = Math.floor(t / stepDur);
    const stepLocalT = t - stepIdx * stepDur;
    const noteHz = spec.notesHz[stepIdx % spec.notesHz.length];
    const bassIdx = Math.floor(t / (beatDur * 2)) % spec.bassHz.length;
    const bassHz = spec.bassHz[bassIdx];

    // Plucky percussive envelope so even 0.5s sounds immediately musical and distinct
    const env = Math.min(1, stepLocalT / 0.01) * Math.exp(-stepLocalT * 4.5);
    const bassEnv = Math.exp(-((t % beatDur) * 3.2));

    // Simple kick drum pulse on each beat
    const beatLocal = t % beatDur;
    const kickEnv = Math.exp(-beatLocal * 24);
    const kick = Math.sin(2 * Math.PI * (120 * Math.exp(-beatLocal * 18) + 42) * beatLocal) * kickEnv * 0.28;

    const lead = sampleOsc(t * noteHz, spec.waveform) * env * 0.34;
    const harm = sampleOsc(t * noteHz * 1.5, 'sine') * env * 0.12;
    const bass = sampleOsc(t * bassHz, 'sine') * bassEnv * 0.28;

    const left = Math.max(-0.95, Math.min(0.95, lead + harm * 0.8 + bass + kick));
    const right = Math.max(-0.95, Math.min(0.95, lead * 0.92 + harm * 1.1 + bass + kick));

    buffer.writeInt16LE(Math.round(left * 32767), offset);
    offset += 2;
    buffer.writeInt16LE(Math.round(right * 32767), offset);
    offset += 2;
  }

  fs.writeFileSync(filePath, buffer);
}

interface PortableCatalogSeed {
  version: number;
  bands: Array<{
    slug: string;
    nameTh: string;
    nameEn: string;
    description?: string;
    accentColor?: string;
    songs: Array<{
      titleTh: string;
      titleEn?: string;
      aliases?: string[];
      album?: string;
      releaseYear?: number | null;
      youtubeVideoId?: string | null;
      externalCoverUrl?: string | null;
      durationSec?: number | null;
      autoStartSec?: number;
      customStartSec?: number | null;
    }>;
  }>;
}

export async function seedInitialCatalog(
  db: CatalogDB,
  demoAudioDir: string,
  includeDemoTracks: boolean,
  catalogSeedPath?: string | null
): Promise<void> {
  // On a fresh database, import the portable catalog-seed.json if available
  if (catalogSeedPath && fs.existsSync(catalogSeedPath) && db.listBands(true).length === 0) {
    try {
      const raw = fs.readFileSync(catalogSeedPath, 'utf8');
      const parsed = JSON.parse(raw) as PortableCatalogSeed;
      if (Array.isArray(parsed.bands) && parsed.bands.length > 0) {
        db.db.exec('BEGIN');
        try {
          for (const b of parsed.bands) {
            const band = db.createBand({
              slug: b.slug,
              nameTh: b.nameTh,
              nameEn: b.nameEn,
              description: b.description ?? '',
              accentColor: b.accentColor ?? '#ff5e3a',
              isDemo: false,
            });
            for (const s of b.songs || []) {
              db.createSong({
                bandId: band.id,
                titleTh: s.titleTh,
                titleEn: s.titleEn ?? '',
                aliases: s.aliases ?? [],
                album: s.album ?? '',
                releaseYear: s.releaseYear ?? null,
                youtubeVideoId: s.youtubeVideoId ?? null,
                externalCoverUrl: s.externalCoverUrl ?? null,
                durationSec: s.durationSec ?? null,
                autoStartSec: s.autoStartSec ?? 0,
                customStartSec: s.customStartSec ?? null,
                isDemo: false,
              });
            }
          }
          db.db.exec('COMMIT');
        } catch (err) {
          db.db.exec('ROLLBACK');
          throw err;
        }
      }
    } catch (err) {
      console.error('Failed to load catalog-seed.json, falling back to default seed:', err);
    }
  }

  let tattooColour = db.getBandBySlug('tattoo-colour');
  if (!tattooColour) {
    tattooColour = db.createBand({
      slug: 'tattoo-colour',
      nameTh: 'แทททูคัลเลอร์',
      nameEn: 'Tattoo Colour',
      description: 'Thai pop-rock / indie band from Smallroom — featured flagship catalog.',
      accentColor: '#ff5e3a',
      isDemo: false,
    });

    for (const meta of TATTOO_COLOUR_DISCOGRAPHY) {
      db.createSong({
        bandId: tattooColour.id,
        titleTh: meta.titleTh,
        titleEn: meta.titleEn,
        aliases: meta.aliases,
        album: meta.album,
        releaseYear: meta.releaseYear,
        isDemo: false,
      });
    }
  }

  if (includeDemoTracks) {
    const existingSongs = db.listSongs({ bandId: tattooColour.id, includeDemo: true });
    const hasDemo = existingSongs.some((s) => s.isDemo);
    if (!hasDemo) {
      fs.mkdirSync(demoAudioDir, { recursive: true });
      for (const spec of DEMO_SYNTH_TRACKS) {
        const audioPath = path.join(demoAudioDir, spec.filename);
        if (!fs.existsSync(audioPath)) {
          writeSyntheticWav(audioPath, spec, 16);
        }
        const autoStartSec = await detectLeadingSilenceEnd(audioPath);
        db.createSong({
          bandId: tattooColour.id,
          titleTh: spec.titleTh,
          titleEn: spec.titleEn,
          aliases: spec.aliases,
          album: 'Demo Synth Pack',
          releaseYear: 2026,
          audioPath,
          durationSec: 16,
          autoStartSec,
          isDemo: true,
        });
      }
    }
  }
}
