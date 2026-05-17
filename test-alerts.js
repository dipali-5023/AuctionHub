const io = require("socket.io-client");
const socket = io("http://localhost:5000");

socket.on("connect", () => {
    console.log("Connected to server!");

    // Simulate a bid being placed
    console.log("Simulating bidPlaced event...");
    socket.emit("bidPlaced", {
        productId: "p1",
        amount: 25000,
        user: "MockBidder"
    });

    
    setTimeout(() => {
        console.log("Simulating newAnnouncement event...");
        socket.emit("newAnnouncement", {
            id: 999,
            message: "System Maintenance scheduled for 2 AM!",
            targetRole: "all"
        });
    }, 2000);
    setTimeout(() => {
        console.log("Simulating timeExtended event...");
        socket.emit("timeExtended", {
            productId: "p1",
            newEndTime: new Date(Date.now() + 3600000).toISOString()
        });
    }, 4000);

    setTimeout(() => {
        console.log("Tests emitted. Check the browser!");
        process.exit(0);
    }, 6000);
});
