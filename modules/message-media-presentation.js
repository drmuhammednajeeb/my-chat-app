/* Presentation-only DOM construction for signed image, video, and generic file attachments. */
(function (root) {
  "use strict";
  function create(dependencies) {
    const documentRef = dependencies && dependencies.document;
    if (!documentRef || typeof documentRef.createElement !== "function") throw new TypeError("MessageMediaPresentation requires document");
    function renderMedia(container, options) {
      const input = options || {}, attachmentType = input.attachmentType, signedUrl = input.signedUrl;
      if (!container || typeof container.append !== "function" || typeof attachmentType !== "string" || !attachmentType || typeof signedUrl !== "string" || !signedUrl || attachmentType.startsWith("audio/")) return null;
      if (attachmentType.startsWith("image/")) {
        const image = documentRef.createElement("img"); image.src = signedUrl; image.alt = "مرفق"; image.loading = "lazy";
        if (typeof input.onOpenImage === "function") image.onclick = function () { input.onOpenImage(image.src); };
        container.append(image); return image;
      }
      if (attachmentType.startsWith("video/")) {
        const video = documentRef.createElement("video"); video.className = "message-video"; video.controls = true; video.preload = "metadata"; video.playsInline = true; video.src = signedUrl; video.setAttribute("aria-label", "مرفق فيديو");
        container.append(video); return video;
      }
      const link = documentRef.createElement("a"); link.href = signedUrl; link.target = "_blank"; link.rel = "noopener noreferrer"; link.textContent = "فتح المرفق"; link.style.color = "var(--accent)"; container.append(link); return link;
    }
    return Object.freeze({ renderMedia });
  }
  root.BizmindMessageMediaPresentation = Object.freeze({ create });
})(typeof window !== "undefined" ? window : globalThis);
