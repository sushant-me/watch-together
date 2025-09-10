// server.js - simple signaling server using Express + Socket.io
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });

app.use(express.static(path.join(__dirname, "public")));

const rooms = {}; // roomId -> Set(socketId)

io.on("connection", (socket) => {
  console.log("socket connected", socket.id);

  socket.on("join-room", (roomId) => {
    socket.join(roomId);
    socket.roomId = roomId;
    rooms[roomId] = rooms[roomId] || new Set();

    // send existing peers to newcomer
    const others = Array.from(rooms[roomId]);
    socket.emit("all-users", others);

    // add to room
    rooms[roomId].add(socket.id);

    // notify others
    socket.to(roomId).emit("user-joined", socket.id);
    console.log(`${socket.id} joined ${roomId}`);
  });

  // signaling messages (targeted)
  socket.on("offer", (payload) => {
    io.to(payload.target).emit("offer", {
      sdp: payload.sdp,
      caller: socket.id,
    });
  });
  socket.on("answer", (payload) => {
    io.to(payload.target).emit("answer", {
      sdp: payload.sdp,
      caller: socket.id,
    });
  });
  socket.on("ice-candidate", (payload) => {
    io.to(payload.target).emit("ice-candidate", {
      candidate: payload.candidate,
      from: socket.id,
    });
  });

  // sync controls broadcast to room except sender
  socket.on("sync-control", (data) => {
    if (socket.roomId) socket.to(socket.roomId).emit("sync-control", data);
  });

  socket.on("disconnect", () => {
    if (socket.roomId && rooms[socket.roomId]) {
      rooms[socket.roomId].delete(socket.id);
      socket.to(socket.roomId).emit("user-left", socket.id);
    }
    console.log("socket disconnected", socket.id);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () =>
  console.log("Signaling server running on port", PORT)
);
