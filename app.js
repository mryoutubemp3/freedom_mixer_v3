const express = require('express');
const { spawn } = require('child_process');
const path = require('path');

const app = express();
const PORT = 3333;

app.use(express.json());
app.use(express.static('public'));
app.use('/downloads', express.static(path.join(__dirname,'downloads')));

//////////////////////////////////////////////////////////
// ⚙️ CONFIG (STABLE)
//////////////////////////////////////////////////////////
const RANDOM_MODE = true;

const MIN_WAIT = 2000;   // 2 sec
const MAX_WAIT = 6000;   // 6 sec

const MIN_SLOTS = 3;
const MAX_SLOTS = 9;

const RETRY_DELAY = 4000;

const foreverJobs = new Map();
const latestFiles = new Map();

//////////////////////////////////////////////////////////
// 🎲 HELPERS
//////////////////////////////////////////////////////////
function rand(min,max){
  return Math.floor(Math.random()*(max-min+1))+min;
}

function getDelay(){
  return RANDOM_MODE ? rand(MIN_WAIT,MAX_WAIT) : 2000;
}

function getSlots(){
  return RANDOM_MODE ? rand(MIN_SLOTS,MAX_SLOTS) : 3;
}

function shuffle(arr){
  return arr.sort(()=>Math.random()-0.5);
}

//////////////////////////////////////////////////////////
// 🔥 INFO (THUMBNAILS FAST)
//////////////////////////////////////////////////////////
app.post('/info',(req,res)=>{
  const { url } = req.body;

  const ytdlp = spawn('yt-dlp',[
    url,
    '--dump-single-json',
    '--no-playlist',
    '--no-warnings',
    '--js-runtimes','node'
  ]);

  let data='';

  ytdlp.stdout.on('data',d=>data+=d.toString());

  ytdlp.on('close',()=>{
    try{
      const json = JSON.parse(data);
      res.json({
        title: json.title,
        thumbnail: json.thumbnail,
        duration: json.duration
      });
    }catch{
      res.status(500).json({error:'fail'});
    }
  });
});

//////////////////////////////////////////////////////////
// ♾️ LOOP ENGINE (STABLE + RETRY)
//////////////////////////////////////////////////////////
function runLoop(jobId){

  if(!foreverJobs.has(jobId)) return;

  const job = foreverJobs.get(jobId);

  if(job.pool.length === 0){
    job.pool = shuffle([...job.original]);
    console.log("🔄 NEW SHUFFLE CYCLE");
  }

  const video = job.pool.pop();
  const wait = getDelay();

  console.log("\n♾️ LOOP");
  console.log("🎵 TRACK:", video);
  console.log("🧩 SLOT:", job.slot,"/",job.maxSlots);
  console.log("⏱ WAIT:", wait);

  const output = path.join(
    __dirname,
    'downloads',
    `%(title)s_${job.slot}.%(ext)s`
  );

  const ytdlp = spawn('yt-dlp',[
    video,
    '--extract-audio',
    '--audio-format','mp3',
    '--audio-quality','192K',

    '--force-overwrites',
    '--no-cache-dir',
    '--no-continue',

    '--no-check-certificates',

    '--extractor-args','youtube:player_client=android,web',

    '--js-runtimes','node',

    '--output',output,
    '--restrict-filenames'
  ]);

  let filename=null;

  ytdlp.stdout.on('data',(d)=>{
    const line = d.toString();
    console.log(line.trim());

    const match = line.match(/Destination:\s*(.*)/);
    if(match){
      filename = path.basename(match[1]);
    }
  });

  ytdlp.stderr.on('data',(d)=>{
    console.log("⚠️", d.toString().trim());
  });

  ytdlp.on('close',(code)=>{

    if(code===0 && filename){
      console.log("✅ DONE:", filename);

      latestFiles.set(video,{
        file:`/downloads/${filename}`,
        name:filename
      });

    } else {
      console.log("❌ FAIL → retrying...");

      setTimeout(()=>{
        runLoop(jobId);
      }, RETRY_DELAY);

      return;
    }

    // next slot
    job.slot++;
    if(job.slot > job.maxSlots) job.slot = 1;

    job.maxSlots = getSlots();

    foreverJobs.set(jobId,job);

    setTimeout(()=>runLoop(jobId),wait);
  });
}

//////////////////////////////////////////////////////////
// 🔥 CONVERT
//////////////////////////////////////////////////////////
app.post('/convert',(req,res)=>{
  const { urls, forever } = req.body;

  if(!urls || !urls.length){
    return res.status(400).json({error:'no_urls'});
  }

  if(forever){

    const jobId = Date.now().toString();

    foreverJobs.set(jobId,{
      original:[...urls],
      pool:shuffle([...urls]),
      slot:1,
      maxSlots:getSlots()
    });

    console.log("♾️ FOREVER START:",jobId);

    runLoop(jobId);

    return res.json({status:'started'});
  }

  res.json({status:'ok'});
});

//////////////////////////////////////////////////////////
// 🔥 LIVE STATUS
//////////////////////////////////////////////////////////
app.get('/status',(req,res)=>{
  res.json(Object.fromEntries(latestFiles));
});

app.listen(PORT,()=>{
  console.log("Running http://localhost:"+PORT);
});
