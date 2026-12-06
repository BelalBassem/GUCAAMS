export function stopSpeaking() {
  window.speechSynthesis?.cancel()
}

export function speakDirections(text) {
  if (!window.speechSynthesis || typeof SpeechSynthesisUtterance === 'undefined') return
  stopSpeaking()
  const speech = new SpeechSynthesisUtterance(text)
  speech.lang = 'en-US'
  window.speechSynthesis.speak(speech)
}
