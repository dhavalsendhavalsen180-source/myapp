// ================= GLOBAL CALL LISTENER =================

// Only parent app_shell should run the shared socket.
// Child iframe pages must not create duplicate connections.
if (window.parent !== window) {
    console.log("Shared call listener handled by parent");
} else if (typeof io !== "undefined") {

    if (!window.InsChatGlobalCallLoaded) {
        window.InsChatGlobalCallLoaded = true;

        window.socket = window.socket || io({
            reconnection: true,
            reconnectionAttempts: Infinity,
            reconnectionDelay: 1000
        });

        const globalSocket = window.socket;

        // ================= GLOBAL PRESENCE =================
        window.InsChatPresenceLoaded = true;
        let presenceHeartbeat = null;

        function startGlobalPresence() {
            if (!globalSocket.connected) return;

            globalSocket.emit("presence_start");

            if (presenceHeartbeat) {
                clearInterval(presenceHeartbeat);
            }

            presenceHeartbeat = setInterval(() => {
                if (globalSocket.connected) {
                    globalSocket.emit("presence_heartbeat");
                }
            }, 20000);
        }

        globalSocket.on("connect", startGlobalPresence);

        if (globalSocket.connected) {
            startGlobalPresence();
        }

        console.log("InsChat shared call listener loaded");

        function joinGlobalUserRoom() {
            if (!globalSocket.connected) return;

            console.log("JOINING GLOBAL USER ROOM:", globalSocket.id);
            globalSocket.emit("join_user_room");
        }

        globalSocket.on("connect", joinGlobalUserRoom);

        // Socket pehle se connected ho to bhi room join kare
        if (globalSocket.connected) {
            joinGlobalUserRoom();
        }

        globalSocket.on("incoming_call", (d) => {

            console.log("INCOMING CALL RECEIVED:", d);

            if (!d || !d.chat_id) return;

            try {
                sessionStorage.setItem("inschat_incoming_call", JSON.stringify({
                    chat_id: d.chat_id,
                    type: d.type || "audio",
                    time: Date.now()
                }));
            } catch (e) {
                console.log("Incoming call storage failed:", e);
            }

            window.location.href =
                "/call/" + d.chat_id +
                "?caller=0&type=" + encodeURIComponent(d.type || "audio");
        });
    }
}
