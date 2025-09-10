// client.js - plain JS frontend (no frameworks)
// Requirements: server running at same origin (we serve static files from server.js)

const socket = io(); // auto connects to same origin
let localCamStream = null;
let screenStream = null;
const pcs = {}; // peerId -> PC
let isCameraOn = false;

// simple ICE config; add TURN entries when you have them
const ICE_CONFIG = { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] };

// UI elements
const roomInput = document.getElementById("roomInput");
const isHostCheckbox = document.getElementById("isHost");
const joinBtn = document.getElementById("joinBtn");
const shareBtn = document.getElementById("shareBtn");
const toggleCameraBtn = document.getElementById("toggleCameraBtn");

const screenVideo = document.getElementById("screenVideo");
const selfCam = document.getElementById("selfCam");
const peersDiv = document.getElementById("peers");

// Ensure selfCam plays after metadata loads
selfCam.addEventListener("loadedmetadata", () => {
  selfCam.play().catch((e) => console.warn("Self cam play failed:", e));
});

// Helper: Create video element for peers
function createVideoEl(id, muted = false) {
  const wrap = document.createElement("div");
  wrap.className = "peer-tile";
  wrap.id = "peer_" + id;
  const v = document.createElement("video");
  v.autoplay = true;
  v.playsInline = true;
  v.muted = muted;
  wrap.appendChild(v);
  peersDiv.appendChild(wrap);
  return v;
}

function removePeerEl(id) {
  const el = document.getElementById("peer_" + id);
  if (el) el.remove();
}

// Update peer connections with camera stream
function updatePeerConnectionsWithCamera() {
  Object.keys(pcs).forEach((id) => {
    const pc = pcs[id];
    if (localCamStream && isCameraOn) {
      localCamStream.getVideoTracks().forEach((track) => {
        const sender = pc.getSenders().find((s) => s.track === track);
        if (!sender) {
          pc.addTrack(track, localCamStream);
        }
      });
    } else {
      pc.getSenders().forEach((sender) => {
        if (sender.track && sender.track.kind === "video" && !screenStream) {
          pc.removeTrack(sender);
        }
      });
    }
  });
}

// Toggle camera on/off
async function toggleCamera() {
  try {
    if (isCameraOn) {
      // Turn off camera
      if (localCamStream) {
        localCamStream.getTracks().forEach((track) => track.stop());
        localCamStream = null;
        selfCam.srcObject = null;
      }
      isCameraOn = false;
      toggleCameraBtn.textContent = "Turn Camera On";
      updatePeerConnectionsWithCamera();
      console.log("Camera turned off");
    } else {
      // Turn on camera
      localCamStream = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: false,
      });
      selfCam.srcObject = localCamStream;
      selfCam.muted = true;
      isCameraOn = true;
      toggleCameraBtn.textContent = "Turn Camera Off";
      updatePeerConnectionsWithCamera();
      console.log("Camera turned on");
    }
  } catch (e) {
    console.error("Toggle camera error:", e.name, e.message);
    let errorMsg = "Could not access camera. ";
    if (e.name === "NotAllowedError") {
      errorMsg +=
        "Permission denied. Check browser settings and allow camera access.";
    } else if (e.name === "NotFoundError") {
      errorMsg += "No camera found. Ensure a camera is connected.";
    } else if (e.name === "NotReadableError") {
      errorMsg +=
        "Camera in use by another app. Close other apps and try again.";
    } else if (e.name === "OverconstrainedError") {
      errorMsg += "Camera constraints not supported. Try a different device.";
    } else {
      errorMsg += "Error: " + e.message;
    }
    alert(errorMsg);
    isCameraOn = false;
    toggleCameraBtn.textContent = "Turn Camera On";
  }
}

// PeerConnection factory
function makePeerConnection(peerId) {
  if (pcs[peerId]) return pcs[peerId];
  const pc = new RTCPeerConnection(ICE_CONFIG);

  // Add local tracks (camera or screen if present)
  if (localCamStream && isCameraOn) {
    localCamStream
      .getVideoTracks()
      .forEach((t) => pc.addTrack(t, localCamStream));
  }
  if (screenStream) {
    screenStream.getTracks().forEach((t) => pc.addTrack(t, screenStream));
  }

  pc.onicecandidate = (e) => {
    if (e.candidate) {
      socket.emit("ice-candidate", { target: peerId, candidate: e.candidate });
    }
  };

  pc.ontrack = (e) => {
    const remoteStream = e.streams[0] || new MediaStream();
    if (
      remoteStream.getAudioTracks &&
      remoteStream.getAudioTracks().length > 0
    ) {
      screenVideo.srcObject = remoteStream;
      screenVideo.play().catch(() => {});
    } else {
      let v = document.querySelector("#peer_" + peerId + " video");
      if (!v) v = createVideoEl(peerId, false);
      v.srcObject = remoteStream;
    }
  };

  pcs[peerId] = pc;
  return pc;
}

// Signaling handlers
socket.on("connect", () => console.log("socket connected", socket.id));

socket.on("all-users", (users) => {
  users.forEach(async (id) => {
    const pc = makePeerConnection(id);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    socket.emit("offer", { target: id, sdp: pc.localDescription });
  });
});

socket.on("user-joined", async (id) => {
  const pc = makePeerConnection(id);
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  socket.emit("offer", { target: id, sdp: pc.localDescription });
});

socket.on("offer", async (payload) => {
  const pc = makePeerConnection(payload.caller);
  await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  socket.emit("answer", { target: payload.caller, sdp: pc.localDescription });
});

socket.on("answer", async (payload) => {
  const pc = pcs[payload.caller];
  if (!pc) return;
  await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
});

socket.on("ice-candidate", async (payload) => {
  const pc = pcs[payload.from];
  if (!pc) return;
  try {
    await pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
  } catch (e) {
    console.warn(e);
  }
});

socket.on("user-left", (id) => {
  if (pcs[id]) {
    pcs[id].close();
    delete pcs[id];
  }
  removePeerEl(id);
});

socket.on("sync-control", (data) => {
  if (!screenVideo || !data) return;
  if (data.action === "play") screenVideo.play().catch(() => {});
  if (data.action === "pause") screenVideo.pause();
  if (data.action === "seek") screenVideo.currentTime = data.time;
});

// UI actions
joinBtn.onclick = async () => {
  const room = (roomInput.value || "movie-night").trim();
  const isHost = isHostCheckbox.checked;

  if (!isHost) {
    try {
      localCamStream = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: false,
      });
      selfCam.srcObject = localCamStream;
      selfCam.muted = true;
      isCameraOn = true;
      toggleCameraBtn.textContent = "Turn Camera Off";
      console.log("Camera stream attached successfully");
    } catch (e) {
      console.error("Camera error:", e.name, e.message);
      let errorMsg = "Could not access camera. Continue without camera?";
      if (e.name === "NotAllowedError") {
        errorMsg =
          "Camera permission denied. Check browser settings and allow camera access.";
      } else if (e.name === "NotFoundError") {
        errorMsg = "No camera found. Ensure a camera is connected.";
      } else if (e.name === "NotReadableError") {
        errorMsg =
          "Camera in use by another app. Close other apps and try again.";
      } else if (e.name === "OverconstrainedError") {
        errorMsg = "Camera constraints not supported. Try a different device.";
      }
      if (!confirm(errorMsg)) return;
      isCameraOn = false;
      toggleCameraBtn.textContent = "Turn Camera On";
    }
  }

  // Show camera toggle button for all users
  toggleCameraBtn.style.display = "block";
  shareBtn.disabled = !isHost; // Enable share button for host only
  socket.emit("join-room", room);
  joinBtn.disabled = true;
  roomInput.disabled = true;
  isHostCheckbox.disabled = true;
};

toggleCameraBtn.onclick = toggleCamera;

// Start screen share (host)
shareBtn.onclick = async () => {
  try {
    screenStream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: true,
    });
    screenVideo.srcObject = screenStream;
    screenVideo.muted = true;
    screenVideo.play().catch(() => {});

    Object.keys(pcs).forEach((id) => {
      const pc = pcs[id];
      screenStream
        .getTracks()
        .forEach((track) => pc.addTrack(track, screenStream));
    });

    const vTrack = screenStream.getVideoTracks()[0];
    if (vTrack)
      vTrack.addEventListener("ended", () => {
        screenStream = null;
      });
  } catch (e) {
    console.error("screen share failed", e);
    alert(
      'Failed to start screen share. If sharing a tab, ensure you check "Share audio" in the dialog.'
    );
  }
};

// Controls: play, pause, seek, skip
function broadcastControl(action, time = null) {
  socket.emit("sync-control", { action, time });
}

playBtn.onclick = () => {
  screenVideo.play().catch(() => {});
  broadcastControl("play");
};
pauseBtn.onclick = () => {
  screenVideo.pause();
  broadcastControl("pause");
};
back10.onclick = () => {
  const t = Math.max(0, (screenVideo.currentTime || 0) - 10);
  screenVideo.currentTime = t;
  broadcastControl("seek", t);
};
fwd10.onclick = () => {
  const t = Math.min(
    screenVideo.duration || 99999,
    (screenVideo.currentTime || 0) + 10
  );
  screenVideo.currentTime = t;
  broadcastControl("seek", t);
};

// Update seek slider while playing
screenVideo.addEventListener("loadedmetadata", () => {
  seek.max = screenVideo.duration || 100;
});
screenVideo.addEventListener("timeupdate", () => {
  seek.value = screenVideo.currentTime || 0;
});
seek.addEventListener("input", (e) => {
  const t = parseFloat(e.target.value);
  screenVideo.currentTime = t;
  broadcastControl("seek", t);
});
