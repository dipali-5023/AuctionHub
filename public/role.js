function selectRole(role) {
    const username = localStorage.getItem("username") || localStorage.getItem("auctionUser");

    if (!username) {
        alert("Session expired. Please login again.");
        window.location.href = "index.html";
        return;
    }

    fetch("http://localhost:5000/api/auth/set-role", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, role })
    })
    .then(res => res.json())
    .then(data => {
        if (!data.success) {
            alert(data.message);
            return;
        }

        window.location.href = data.next; // backend will send buyer.html or seller.html
    })
    .catch(err => {
        console.error(err);
        alert("Server error");
    });
}
