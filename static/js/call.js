// ================= SOCKET =================
const socket = window.socket || io({
  reconnection: true,
  reconnectionAttempts: Infinity,
  reconnectionDelay: 1000
});

window.socket = socket;

let pc = null;
let localStream = null;
let pendingIceCandidates = [];
let iceRestarting = false;
let iceRestartAttempts = 0;
let iceRestartTimer = null;
let iceRestartTimeout = null;
let chatId = window.CALL_CHAT_ID;
let callType = window.CALL_TYPE;   // null on receiver page by default

console.log("CALL PAGE");
console.log("socket =", socket);
console.log("connected =", socket.connected);
console.log("chatId =", chatId);

const ice = {
  iceServers: [
    {
      urls: "stun:stun.l.google.com:19302"
    }
  ]
};

const ring = new Audio("/static/sounds/inschat.mp3");
ring.loop = true;

try {
    const savedIncomingCall = JSON.parse(
        sessionStorage.getItem("inschat_incoming_call") || "null"
    );

    if (
        savedIncomingCall &&
        Number(savedIncomingCall.chat_id) === Number(chatId) &&
        Date.now() - Number(savedIncomingCall.time) < 30000
    ) {
        callType = savedIncomingCall.type || callType;

        ring.play().catch((e) => {
            console.log("Incoming ringtone blocked:", e);
        });
    }

    sessionStorage.removeItem("inschat_incoming_call");
} catch (e) {
    console.log("Incoming call restore failed:", e);
}

const overlay = document.getElementById("callOverlay");
const localVideo = document.getElementById("localVideo");
const remoteVideo = document.getElementById("remoteVideo");
const acceptBtn = document.getElementById("acceptCall");

console.log("acceptBtn =", acceptBtn);

const endBtn = document.getElementById("endCall");

const muteMicBtn = document.getElementById("muteMic");
const toggleCameraBtn = document.getElementById("toggleCamera");

let micMuted = false;
let cameraOff = false;

if (muteMicBtn) {
  muteMicBtn.onclick = () => {
    if (!localStream) return;

    const tracks = localStream.getAudioTracks();
    if (!tracks.length) return;

    micMuted = !micMuted;

    tracks.forEach(track => {
      track.enabled = !micMuted;
    });

    const micIcon = document.getElementById("micIcon");

    if (micIcon) {
      micIcon.innerHTML = micMuted
        ? '<path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9V5a3 3 0 0 0-5.83-1M5 10v2a7 7 0 0 0 11.9 5M19 10v2a7 7 0 0 1-.8 3.3M12 19v3M8 22h8M3 3l18 18"/>'
        : '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2"/><path d="M12 19v3M8 22h8"/>';
    }
  };
}

if (toggleCameraBtn) {
  toggleCameraBtn.onclick = () => {
    if (!localStream) return;

    const tracks = localStream.getVideoTracks();
    if (!tracks.length) return;

    cameraOff = !cameraOff;

    tracks.forEach(track => {
      track.enabled = !cameraOff;
    });

    socket.emit("camera_status", {
      chat_id: chatId,
      camera_off: cameraOff
    });

    const cameraIcon = document.getElementById("cameraIcon");

    if (cameraIcon) {
      cameraIcon.innerHTML = cameraOff
        ? '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="m16 10 5-3v10l-5-3z"/><path d="M3 3l18 18"/>'
        : '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="m16 10 5-3v10l-5-3z"/>';
    }
  };
}

// ---------- FRONT / BACK CAMERA SWITCH ----------
const switchCameraBtn = document.getElementById("switchCamera");
let currentFacingMode = "user";
let switchingCamera = false;

if (switchCameraBtn) {
  alert("BACK CAMERA BUTTON CLICKED");
  switchCameraBtn.onclick = async () => {
    if (!localStream || !pc || callType !== "video") return;
    if (switchingCamera) return;

    switchingCamera = true;
    switchCameraBtn.disabled = true;

    let newTrack = null;

    try {
      const newStream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 30, max: 30 },
          facingMode: {
            ideal: currentFacingMode === "user" ? "environment" : "user"
          }
        }
      });

      newTrack = newStream.getVideoTracks()[0];

      if (!newTrack) {
        throw new Error("Camera track not found");
      }

      const videoSender = pc.getSenders().find(
        sender => sender.track && sender.track.kind === "video"
      );

      if (!videoSender) {
        throw new Error("Video sender not found");
      }

      await videoSender.replaceTrack(newTrack);

      const oldTrack = localStream.getVideoTracks()[0];

      if (oldTrack) {
        localStream.removeTrack(oldTrack);
      }

      localStream.addTrack(newTrack);
      newTrack.enabled = !cameraOff;

      if (oldTrack) {
        oldTrack.stop();
      }

      localVideo.srcObject = localStream;
      localVideo.play().catch(() => {});

      currentFacingMode =
        currentFacingMode === "user" ? "environment" : "user";

      console.log("INSCHAT CAMERA SWITCHED:", currentFacingMode);

    } catch (error) {
      console.error("CAMERA SWITCH ERROR:", error);

      if (newTrack) newTrack.stop();

      if (callStatus) {
        callStatus.innerText = "Camera switch failed";
      }
    } finally {
      switchingCamera = false;
      switchCameraBtn.disabled = false;
    }
  };
}

const callerName = document.getElementById("callerName");
const callStatus = document.getElementById("callStatus");
const networkStatus = document.getElementById("networkStatus");
const callerInfo = document.getElementById("callerInfo");

function setNetworkStatus(message, visible = true) {
  if (!networkStatus) return;

  networkStatus.textContent = message;
  networkStatus.style.display = visible ? "block" : "none";
}

// Remote camera status
let remoteCameraOff = false;

// Remote video and profile photo display
function updateCallDisplay() {
  const showRemoteVideo =
    callType === "video" &&
    remoteVideo.srcObject &&
    !remoteCameraOff;

  if (showRemoteVideo) {
    remoteVideo.style.display = "block";
    callerInfo.style.display = "none";
    remoteVideo.style.filter = "none";
    remoteVideo.style.transform = "none";
  } else {
    remoteVideo.style.display = "none";
    callerInfo.style.display = "flex";
  }
}

// Receive remote camera status
socket.on("camera_status", d => {
  if (Number(d.chat_id) !== Number(chatId)) return;

  remoteCameraOff = !!d.camera_off;
  updateCallDisplay();
});


// Remote video received
remoteVideo.addEventListener("loadedmetadata", () => {
  updateCallDisplay();
});

remoteVideo.addEventListener("playing", () => {
  updateCallDisplay();
});

// ---------- HELPERS ----------
function reset() {
  ring.pause();
  pendingIceCandidates = [];

  clearTimeout(iceRestartTimer);
  clearTimeout(iceRestartTimeout);
  iceRestarting = false;
  iceRestartAttempts = 0;

  if (pc) pc.close();
  pc = null;

  if (localStream) {
    localStream.getTracks().forEach(t => t.stop());
    localStream = null;
  }
}

async function restartCallConnection() {
  if (!window.IS_CALLER || !pc || !socket.connected) return;
  if (iceRestarting || iceRestartAttempts >= 3) return;

  iceRestarting = true;
  clearTimeout(iceRestartTimeout);
  iceRestartTimeout = setTimeout(() => {
    iceRestarting = false;
    setNetworkStatus("Poor Network");
  }, 10000);
  iceRestartAttempts++;

  try {
    setNetworkStatus("Reconnecting...");

    const offer = await pc.createOffer({ iceRestart: true });
    await pc.setLocalDescription(offer);

    socket.emit("webrtc_offer", {
      chat_id: chatId,
      offer: pc.localDescription,
      type: callType
    });

  } catch (e) {
    console.error("ICE RESTART ERROR:", e);
    iceRestarting = false;
  }
}

function createPeer() {

  pc = new RTCPeerConnection(ice);

  pc.ontrack = (e) => {

    console.log("REMOTE STREAM RECEIVED");

    remoteVideo.srcObject = e.streams[0];

    remoteVideo.style.display = "block";

    remoteVideo.play().catch(err => {
      console.log("Remote video play error:", err);
    });

  };

  pc.onicecandidate = (e) => {

    if (e.candidate) {

      socket.emit("webrtc_ice", {
        chat_id: chatId,
        candidate: e.candidate
      });

    }

  };

  pc.oniceconnectionstatechange = () => {
    if (!pc) return;

    const state = pc.iceConnectionState;
    console.log("ICE STATE:", state);

    if (state === "checking") {
      setNetworkStatus("Connecting...");
    } else if (state === "connected" || state === "completed") {
      clearTimeout(iceRestartTimer);
      iceRestarting = false;
      iceRestartAttempts = 0;
      if (callType === "video") {
        const header = document.getElementById("inschatCallHeader");
        const frame = document.querySelector(".inschat-neon-frame");

        if (header) header.style.display = "flex";
        if (frame) frame.style.display = "block";
      }
      setNetworkStatus("Connected");
      setTimeout(() => setNetworkStatus("", false), 2000);
    } else if (state === "disconnected") {
      setNetworkStatus("Reconnecting...");

      if (window.IS_CALLER) {
        clearTimeout(iceRestartTimer);

        iceRestartTimer = setTimeout(() => {
          if (pc && pc.iceConnectionState === "disconnected") {
            restartCallConnection();
          }
        }, 4000);
      }
    } else if (state === "failed") {
      setNetworkStatus("Poor Network");

      if (window.IS_CALLER) {
        clearTimeout(iceRestartTimer);

        iceRestartTimer = setTimeout(() => {
          restartCallConnection();
        }, 2000);
      }
    }
  };

  pc.onconnectionstatechange = () => {
    if (!pc) return;

    console.log("STATE:", pc.connectionState);

    if (pc.connectionState === "disconnected") {
      setNetworkStatus("Reconnecting...");
    } else if (pc.connectionState === "failed") {
      setNetworkStatus("Poor Network");
    }
  };

}

// ---------- OUTGOING CALL ----------
async function startOutgoing() {
  console.log("startOutgoing() called");
  try {

    localStream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: callType === "video" ? {
        width: { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: 30, max: 30 },
        facingMode: "user"
      } : false
    });

  } catch {
    alert("Mic / Camera permission required");
    return;
  }

  createPeer();
  localVideo.srcObject = localStream;
  localStream.getTracks().forEach(t => pc.addTrack(t, localStream));

  // tell backend → call ringing
  console.log("EMITTING CALL REQUEST", chatId, callType);
  socket.emit("call_request", { chat_id: chatId, type: callType });
}

// ACCEPT INCOMING
if (acceptBtn) {
  acceptBtn.type = "button";

  acceptBtn.onclick = async (event) => {
    event.preventDefault();

    console.log("ACCEPT BUTTON CLICKED");

    if (callStatus) {
      callStatus.innerText = "Camera aur microphone connect ho rahe hain...";
    }

    try {
      localStream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: callType === "video" ? {
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 30, max: 30 },
          facingMode: "user"
        } : false
      });

      console.log("MEDIA ACCESS GRANTED");

      createPeer();

      localVideo.srcObject = localStream;
      localVideo.muted = true;
      localVideo.play().catch(() => {});

      localStream.getTracks().forEach(track => {
        pc.addTrack(track, localStream);
      });

      if (callStatus) {
        callStatus.innerText = "Connecting...";
      }

      socket.emit("call_accept", {
        chat_id: chatId
      });

      console.log("CALL ACCEPT EMITTED");

      // IMPORTANT:
      // callOverlay ko hide nahi karna hai.
      // Isi ke andar remote video aur call screen hai.

    } catch (e) {
      console.error("ACCEPT MEDIA ERROR:", e);

      if (callStatus) {
        callStatus.innerText =
          "Camera/Microphone error: " + (e.message || e.name);
      }

      alert("Camera/Microphone error: " + (e.message || e.name));
    }
  };
}

// ---------- END ----------
function endCall() {
  socket.emit("call_ended", { chat_id: chatId });
  reset();
  window.location.href = `/messages/chat/${chatId}`;
}
endBtn.onclick = endCall;

// ---------- SOCKET EVENTS ----------

// incoming ringing event (receiver side)
socket.on("incoming_call", d => {
  alert("incoming_call: " + JSON.stringify(d));
  console.log("incoming_call =", d);
  if (Number(d.chat_id) !== Number(chatId)) return;

  callType = d.type;

  overlay.style.display = "flex";   // show popup
  ring.play().catch(()=>{});
});


socket.on("call_accepted", async (d) => {
  console.log("CALL ACCEPTED EVENT:", d);

  if (!window.location.pathname.startsWith("/call/")) {
    window.location.href =
      `/call/${d.chat_id}?caller=1&type=${d.type}`;
    return;
  }

  ring.pause();
  callType = d.type;

  // Receiver offer nahi banayega
  if (!window.IS_CALLER) {
    console.log("RECEIVER WAITING FOR OFFER");
    callStatus.innerText = "Connecting...";
    return;
  }

  callStatus.innerText = "Connecting...";

  if (!pc) {
    createPeer();

    localStream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: d.type === "video" ? {
        width: { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: 30, max: 30 },
        facingMode: "user"
      } : false
    });

    localVideo.srcObject = localStream;

    localStream.getTracks().forEach(track => {
      pc.addTrack(track, localStream);
    });
  }

  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);

  socket.emit("webrtc_offer", {
    chat_id: chatId,
    offer: pc.localDescription,
    type: d.type
  });
});


// offer received (receiver creates answer)
socket.on("webrtc_offer", async d => {

  console.log("WEBRTC OFFER RECEIVED");

  if (!pc)
    createPeer();

  if (!localStream) {

    localStream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: d.type === "video" ? {
        width: { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: 30, max: 30 },
        facingMode: "user"
      } : false
    });

    localVideo.srcObject = localStream;

    localStream.getTracks().forEach(track => {
      pc.addTrack(track, localStream);
    });
  }

  await pc.setRemoteDescription(
    new RTCSessionDescription(d.offer)
  );

  await applyPendingIce();

  iceRestarting = false;
  clearTimeout(iceRestartTimer);
  clearTimeout(iceRestartTimeout);

  const answer = await pc.createAnswer();

  await pc.setLocalDescription(answer);

  socket.emit("webrtc_answer", {
    chat_id: chatId,
    answer: pc.localDescription
  });
});

// caller receives answer
socket.on("webrtc_answer", async d => {
  if (!pc) return;

  await pc.setRemoteDescription(
    new RTCSessionDescription(d.answer)
  );

  await applyPendingIce();
  iceRestarting = false;
  clearTimeout(iceRestartTimer);
  clearTimeout(iceRestartTimeout);
});

// ICE exchange
socket.on("webrtc_ice", async d => {
  if (!pc || !d.candidate) return;

  const candidate = new RTCIceCandidate(d.candidate);

  if (!pc.remoteDescription) {
    pendingIceCandidates.push(candidate);
    console.log("ICE QUEUED");
    return;
  }

  try {
    await pc.addIceCandidate(candidate);
  } catch (e) {
    console.log("ICE ERROR:", e);
  }
});

async function applyPendingIce() {
  if (!pc || !pc.remoteDescription) return;

  const candidates = pendingIceCandidates;
  pendingIceCandidates = [];

  for (const candidate of candidates) {
    try {
      await pc.addIceCandidate(candidate);
    } catch (e) {
      console.log("PENDING ICE ERROR:", e);
    }
  }
}


// ================= CALL SOCKET READY =================

let callStarted = false;

function onCallSocketReady() {
    console.log("CALL SOCKET CONNECTED:", socket.id);

    if (chatId) {
        socket.emit("join_call_chat", {
            chat_id: chatId
        });
    }

    if (window.IS_CALLER && !callStarted) {
        callStarted = true;

        console.log("STARTING OUTGOING CALL");

        startOutgoing();
    }
}

socket.on("connect", onCallSocketReady);

// Socket pehle se connected ho to bhi call start hogi
if (socket.connected) {
    onCallSocketReady();
}

socket.on("call_rejected", () => {
  ring.pause();
  callStatus.innerText = "Call Rejected";
  setTimeout(endCall, 1000);
});

socket.on("call_timeout", () => {
  ring.pause();
  callStatus.innerText = "No Answer";
  setTimeout(endCall, 1000);
});

socket.on("call_busy", () => {
  ring.pause();
  callStatus.innerText = "User Busy";
  setTimeout(endCall, 1000);
});

socket.on("call_ended", () => {
  ring.pause();
  reset();
  window.location.href = `/messages/chat/${chatId}`;
});
