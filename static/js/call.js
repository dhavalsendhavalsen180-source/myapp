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

const overlay = document.getElementById("callOverlay");
const localVideo = document.getElementById("localVideo");
const remoteVideo = document.getElementById("remoteVideo");
const acceptBtn = document.getElementById("acceptCall");

console.log("acceptBtn =", acceptBtn);

const endBtn = document.getElementById("endCall");
const callerName = document.getElementById("callerName");
const callStatus = document.getElementById("callStatus");

const callerInfo = document.getElementById("callerInfo");

// Remote video display control
function updateCallDisplay() {
  if (callType === "video" && remoteVideo.srcObject) {
    callerInfo.style.display = "none";
    remoteVideo.style.filter = "none";
    remoteVideo.style.transform = "none";
  } else {
    callerInfo.style.display = "flex";
  }
}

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

  if (pc) pc.close();
  pc = null;

  if (localStream) {
    localStream.getTracks().forEach(t => t.stop());
    localStream = null;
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
      console.log("ICE STATE:", pc.iceConnectionState);
  };
  pc.onconnectionstatechange = () => {

    console.log("STATE:", pc.connectionState);

    if (
      pc.connectionState === "failed" ||
      pc.connectionState === "closed"
    ) {
      endCall();
    }

  };

}

// ---------- OUTGOING CALL ----------
async function startOutgoing() {
  console.log("startOutgoing() called");
  try {
    localStream = await navigator.mediaDevices.getUserMedia({
      audio:true,
      video: callType === "video"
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
        video: callType === "video"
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
      video: d.type === "video"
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
      video: d.type === "video"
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
