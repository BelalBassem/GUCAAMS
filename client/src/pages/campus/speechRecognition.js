let model

const sampleRate = 16000

export function initializeSpeechModel() {
  model ??= import('@huggingface/transformers')
    .then(({ pipeline }) => pipeline('automatic-speech-recognition', 'onnx-community/whisper-small', {
      device: 'wasm',
      dtype: 'q8',
    }))
    .catch((error) => {
      model = undefined
      throw error
    })
  return model
}

export async function transcribe(recording) {
  const context = new AudioContext()
  let decoded
  try {
    decoded = await context.decodeAudioData(await recording.arrayBuffer())
  } finally {
    await context.close()
  }
  const resampler = new OfflineAudioContext(1, Math.ceil(decoded.duration * sampleRate), sampleRate)
  const source = resampler.createBufferSource()
  source.buffer = decoded
  source.connect(resampler.destination)
  source.start()
  const audio = (await resampler.startRendering()).getChannelData(0)
  const recognize = await initializeSpeechModel()
  const result = await recognize(audio, { language: 'english', task: 'transcribe' })
  return result.text.trim()
}

export async function recordCommand(signal, onStart) {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    throw new Error('Microphone recording requires a supported browser on HTTPS or localhost.')
  }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
  try {
    const recorder = new MediaRecorder(stream)
    const chunks = []
    const stop = () => {
      if (recorder.state !== 'inactive') recorder.stop()
    }
    let timeout
    await new Promise((resolve, reject) => {
      recorder.ondataavailable = ({ data }) => chunks.push(data)
      recorder.onstop = resolve
      recorder.onerror = ({ error }) => reject(error)
      if (signal.aborted) return resolve()
      recorder.start()
      signal.addEventListener('abort', stop, { once: true })
      timeout = setTimeout(stop, 12000)
      onStart()
    }).finally(() => {
      clearTimeout(timeout)
      signal.removeEventListener('abort', stop)
    })
    return new Blob(chunks, { type: recorder.mimeType })
  } finally {
    stream.getTracks().forEach((track) => track.stop())
  }
}
