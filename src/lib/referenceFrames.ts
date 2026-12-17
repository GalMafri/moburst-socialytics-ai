/**
 * A design reference that is a video is used through one picture taken from it
 * (the design planner looks at pictures). The frame is read in the browser, a
 * second or so in; null when the browser cannot read the video.
 */
export function pictureFromVideo(file: File): Promise<File | null> {
  return new Promise((resolve) => {
    if (typeof document === "undefined" || typeof URL === "undefined" || !URL.createObjectURL) return resolve(null);
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    let settled = false;
    const done = (out: File | null) => { if (settled) return; settled = true; URL.revokeObjectURL(url); resolve(out); };
    video.preload = "auto";
    video.muted = true;
    video.playsInline = true;
    video.onerror = () => done(null);
    video.onloadeddata = () => { video.currentTime = Math.min(1, (video.duration || 1) / 2); };
    video.onseeked = () => {
      try {
        const width = Math.min(1280, video.videoWidth || 0);
        const height = width && video.videoWidth ? Math.round(width * (video.videoHeight / video.videoWidth)) : 0;
        if (!width || !height) return done(null);
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        canvas.getContext("2d")?.drawImage(video, 0, 0, width, height);
        canvas.toBlob((blob) => done(blob ? new File([blob], `${file.name.replace(/\.[^.]+$/, "")}.jpg`, { type: "image/jpeg", lastModified: file.lastModified }) : null), "image/jpeg", 0.85);
      } catch { done(null); }
    };
    setTimeout(() => done(null), 15000);
    video.src = url;
  });
}
