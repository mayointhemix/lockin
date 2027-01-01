// Live camera. Photos taken here get the time and the person's name stamped onto the picture.
// A photo can also be picked from the phone; those are posted as uploads and labelled as such.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { X, SwitchCamera, Video as VideoIcon, Camera as CameraIcon, ImageUp } from 'lucide-react';
import { isIOS } from './lib.js';

const isPhone = () => isIOS() || /Android/i.test(navigator.userAgent);
const MAX_SIDE = 1600;

function stamp(ctx, w, h, text) {
  const size = Math.max(18, Math.round(w / 34));
  ctx.font = `600 ${size}px -apple-system, "Segoe UI", Roboto, sans-serif`;
  ctx.textBaseline = 'bottom';
  const pad = Math.round(size * 0.6);
  const tw = ctx.measureText(text).width;
  ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
  ctx.fillRect(pad, h - pad - size * 1.5, tw + pad * 1.4, size * 1.5);
  ctx.fillStyle = '#fff';
  ctx.fillText(text, pad * 1.7, h - pad - size * 0.2);
}

/**
 * title: heading shown over the camera
 * who: name stamped on the photo
 * onPhoto(file): a JPEG taken just now
 * onNativePhoto() / onNativeVideo(): phone-only fallbacks that open the phone's own camera
 * onUpload(): pick an existing photo instead; uploadNote says how that upload will be treated
 * onClose()
 */
export default function CameraSheet({ title, who, onPhoto, onNativePhoto, onNativeVideo, onUpload, uploadNote, onClose }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const [facing, setFacing] = useState('environment');
  const [state, setState] = useState('starting'); // starting | live | error
  const [error, setError] = useState('');
  const phone = isPhone();

  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  useEffect(() => {
    let cancelled = false;
    setState('starting');
    (async () => {
      stop();
      if (!navigator.mediaDevices?.getUserMedia) { setError('This browser can’t open the camera inside the app.'); setState('error'); return; }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
        if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return; }
        streamRef.current = stream;
        const v = videoRef.current;
        if (v) { v.srcObject = stream; await v.play().catch(() => {}); }
        setState('live');
      } catch (e) {
        if (cancelled) return;
        setError(e?.name === 'NotAllowedError' ? 'Camera access is blocked for Lock In. Allow the camera for Lock In in your device’s settings, then try again.' : 'Couldn’t start the camera.');
        setState('error');
      }
    })();
    return () => { cancelled = true; stop(); };
  }, [facing, stop]);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const shoot = () => {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    const scale = Math.min(1, MAX_SIDE / Math.max(v.videoWidth, v.videoHeight));
    const w = Math.round(v.videoWidth * scale); const h = Math.round(v.videoHeight * scale);
    const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(v, 0, 0, w, h);
    const when = new Date().toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    stamp(ctx, w, h, `${when} · ${who}`);
    canvas.toBlob((blob) => {
      if (!blob) return;
      stop();
      onPhoto(new File([blob], `lockin-${Date.now()}.jpg`, { type: 'image/jpeg' }));
    }, 'image/jpeg', 0.86);
  };

  return (
    <div className="cam" role="dialog" aria-modal="true" aria-label={title}>
      <div className="cam-top">
        <b>{title}</b>
        <button className="cam-btn" onClick={onClose} aria-label="Close camera"><X size={20} /></button>
      </div>

      <div className="cam-view">
        <video ref={videoRef} playsInline muted autoPlay className={state === 'live' ? '' : 'off'} />
        {state === 'starting' ? <p className="cam-msg">Starting the camera…</p> : null}
        {state === 'error' ? (
          <div className="cam-msg">
            <p>{error}</p>
            {phone ? <button className="btn primary" onClick={onNativePhoto}><CameraIcon size={16} aria-hidden="true" />Use the phone’s camera</button> : <p className="muted small">Open Lock In on your phone to use the camera, or upload a photo below.</p>}
          </div>
        ) : null}
      </div>

      <div className="cam-bottom">
        {phone && onNativeVideo ? <button className="cam-btn wide" onClick={onNativeVideo}><VideoIcon size={18} aria-hidden="true" />Video</button> : <span className="cam-spacer" />}
        <button className="shutter" onClick={shoot} disabled={state !== 'live'} aria-label="Take photo" />
        <button className="cam-btn wide" onClick={() => setFacing((f) => (f === 'environment' ? 'user' : 'environment'))} disabled={state === 'starting'}><SwitchCamera size={18} aria-hidden="true" />Flip</button>
      </div>
      <div className="cam-upload">
        <button className="cam-btn wide" onClick={onUpload}><ImageUp size={18} aria-hidden="true" />Upload a photo instead</button>
        <p className="cam-note">{uploadNote}</p>
      </div>
    </div>
  );
}
