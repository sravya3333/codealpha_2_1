/* FULLSTACK PROJECT MANAGEMENT TOOL (Trello/Asana-like)
   Node.js + Express + Socket.IO + MongoDB + Mongoose + ReactJS
   JWT Auth, Projects, Tasks, Comments, Assignments, Notifications
   Run: node project-management-tool.js
   Open: http://localhost:4000

   Requirements:
   npm i express mongoose bcryptjs jsonwebtoken cors socket.io
   npm i react react-dom http-proxy-middleware
*/

// --- SETUP ---
const express = require("express");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const cors = require("cors");
const { Server } = require("socket.io");
const path = require("path");

// --- DB MODELS ---
mongoose.connect("mongodb://localhost:27017/pmtool");

const UserSchema = new mongoose.Schema({
    username: { type: String, unique: true },
    password: String,
    projects: [{ type: mongoose.Schema.Types.ObjectId, ref: "Project" }],
});
const ProjectSchema = new mongoose.Schema({
    name: String,
    members: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    tasks: [{ type: mongoose.Schema.Types.ObjectId, ref: "Task" }],
});
const TaskSchema = new mongoose.Schema({
    title: String,
    description: String,
    project: { type: mongoose.Schema.Types.ObjectId, ref: "Project" },
    assignedTo: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    comments: [{ type: mongoose.Schema.Types.ObjectId, ref: "Comment" }],
    status: { type: String, default: "todo" }
});
const CommentSchema = new mongoose.Schema({
    task: { type: mongoose.Schema.Types.ObjectId, ref: "Task" },
    author: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    text: String,
    createdAt: { type: Date, default: Date.now }
});

const User = mongoose.model("User", UserSchema);
const Project = mongoose.model("Project", ProjectSchema);
const Task = mongoose.model("Task", TaskSchema);
const Comment = mongoose.model("Comment", CommentSchema);

// --- BACKEND ---
const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static("public"));

const JWT_SECRET = "secret-please-change";

// --- MIDDLEWARE ---
function auth(req, res, next) {
    let token = req.headers["authorization"];
    if (!token) return res.sendStatus(401);
    try {
        token = token.replace("Bearer ", "");
        req.user = jwt.verify(token, JWT_SECRET);
        next();
    } catch {
        res.sendStatus(401);
    }
}

// --- AUTH ROUTES ---
app.post("/api/register", async (req, res) => {
    const { username, password } = req.body;
    const hash = await bcrypt.hash(password, 10);
    try {
        const user = await User.create({ username, password: hash });
        res.json({ success: true });
    } catch {
        res.status(400).json({ error: "Username taken." });
    }
});
app.post("/api/login", async (req, res) => {
    const { username, password } = req.body;
    const user = await User.findOne({ username });
    if (!user || !await bcrypt.compare(password, user.password))
        return res.status(400).json({ error: "Invalid credentials" });
    const token = jwt.sign({ id: user._id, username }, JWT_SECRET);
    res.json({ token });
});

// --- API ROUTES ---
app.get("/api/me", auth, async (req, res) => {
    const user = await User.findById(req.user.id).select("-password");
    res.json(user);
});

// Create project
app.post("/api/projects", auth, async (req, res) => {
    const project = await Project.create({ name: req.body.name, members: [req.user.id] });
    await User.findByIdAndUpdate(req.user.id, { $push: { projects: project._id }});
    res.json(project);
});

// Get user's projects
app.get("/api/projects", auth, async (req, res) => {
    const projects = await Project.find({ members: req.user.id }).populate("tasks");
    res.json(projects);
});

// Add member to project
app.post("/api/projects/:id/members", auth, async (req, res) => {
    const { username } = req.body;
    const user = await User.findOne({ username });
    if (!user) return res.status(404).json({ error: "User not found." });
    await Project.findByIdAndUpdate(req.params.id, { $addToSet: { members: user._id } });
    await User.findByIdAndUpdate(user._id, { $addToSet: { projects: req.params.id }});
    res.json({ success: true });
});

// Create task
app.post("/api/projects/:id/tasks", auth, async (req, res) => {
    const task = await Task.create({
        title: req.body.title,
        description: req.body.description,
        project: req.params.id
    });
    await Project.findByIdAndUpdate(req.params.id, { $push: { tasks: task._id }});
    res.json(task);
});

// Assign task
app.post("/api/tasks/:id/assign", auth, async (req, res) => {
    const { username } = req.body;
    const user = await User.findOne({ username });
    if (!user) return res.status(404).json({ error: "User not found." });
    await Task.findByIdAndUpdate(req.params.id, { assignedTo: user._id });
    res.json({ success: true });
});

// Update task status
app.post("/api/tasks/:id/status", auth, async (req, res) => {
    await Task.findByIdAndUpdate(req.params.id, { status: req.body.status });
    res.json({ success: true });
    io.emit("taskUpdated", { taskId: req.params.id, status: req.body.status });
});

// Add comment to task
app.post("/api/tasks/:id/comments", auth, async (req, res) => {
    const comment = await Comment.create({
        task: req.params.id,
        author: req.user.id,
        text: req.body.text
    });
    await Task.findByIdAndUpdate(req.params.id, { $push: { comments: comment._id }});
    res.json(comment);
    io.emit("commentAdded", { taskId: req.params.id, comment });
});

// Get task details
app.get("/api/tasks/:id", auth, async (req, res) => {
    const task = await Task.findById(req.params.id)
        .populate("assignedTo", "username")
        .populate({
            path: "comments",
            populate: { path: "author", select: "username" }
        });
    res.json(task);
});

// --- REALTIME: Socket.IO ---
const server = app.listen(4000, () => console.log("PM Tool running on http://localhost:4000"));
const io = new Server(server, { cors: { origin: "*" } });

io.on("connection", (socket) => {
    socket.on("joinProject", (projectId) => {
        socket.join("project:"+projectId);
    });
    // Notify users of new tasks, status updates & comments
});

// --- PUBLIC FRONTEND (REACT) ---
const frontend = `
<!DOCTYPE html>
<html>
<head>
<title>PM Tool</title>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<style>
body { font-family:sans-serif; background:#f4f4f4; }
input, button, select { margin:4px; padding:5px; }
.card { background:white; padding:10px; margin-bottom:10px; box-shadow:0 1px 4px #ccc; }
.flex { display:flex; gap:10px; }
textarea { width:100%; }
</style>
</head>
<body>
<div id="root"></div>
<script crossorigin src="https://unpkg.com/react@18/umd/react.development.js"></script>
<script crossorigin src="https://unpkg.com/react-dom@18/umd/react-dom.development.js"></script>
<script src="https://cdn.socket.io/4.7.5/socket.io.min.js"></script>
<script>
const { useState, useEffect } = React;

function fetchJSON(url, options={}) {
    return fetch(url, { ...options, headers: {
        "Content-Type":"application/json",
        ...(options.headers||{}),
        ...(window.token ? {Authorization: "Bearer "+window.token} : {})
    }})
    .then(r => r.json());
}

function Login({ onLogin }) {
    const [username, setU] = useState(""); const [password, setP]=useState("");
    const [error, setError]=useState("");
    function login(e){e.preventDefault();
        fetchJSON("/api/login", {method:"POST",body:JSON.stringify({username, password})}).then(res=>{
            if(res.token) { window.token = res.token; onLogin(); }
            else setError(res.error);
        });
    }
    function register(e){e.preventDefault();
        fetchJSON("/api/register",{method:"POST",body:JSON.stringify({username,password})}).then(res=>{
            if(res.success) { login(e); }
            else setError(res.error);
        });
    }
    return <form className="card" onSubmit={login}>
        <h2>Login/Register</h2>
        <input placeholder="username" value={username} onChange={e=>setU(e.target.value)}/>
        <input type="password" placeholder="password" value={password} onChange={e=>setP(e.target.value)}/>
        <button type="submit">Login</button>
        <button onClick={register}>Register</button>
        <div style={{color:'red'}}>{error}</div>
    </form>;
}

function ProjectBoard({ me }) {
    const [projects,setProjects] = useState([]);
    const [name,setName]=useState("");
    const [openProject,setOpen] = useState(null);
    useEffect(()=>{ fetchJSON("/api/projects")
        .then(setProjects); },[]);
    function addProject(){
        fetchJSON("/api/projects", {method:"POST",body:JSON.stringify({name})})
        .then(p=>setProjects(pj=>pj.concat([p])));
        setName("");
    }
    if(openProject) return <ProjectView id={openProject} me={me} onBack={()=>setOpen(null)}/>;
    return <div className="card">
        <h2>Projects</h2>
        <ul>
            {projects.map(p=>
                <li key={p._id}>
                    <b>{p.name}</b> 
                    <button onClick={()=>setOpen(p._id)}>Open</button>
                </li>)}
        </ul>
        <input placeholder="New project name" value={name} onChange={e=>setName(e.target.value)}/>
        <button onClick={addProject}>Add Project</button>
    </div>;
}

function ProjectView({id, me, onBack}) {
    const [project,setProject]=useState(null);
    const [taskTitle,setTT]=useState(""); const [taskDesc,setTD]=useState("");
    const [memberName,setMN]=useState("");
    useEffect(()=>{ 
        fetchJSON("/api/projects").then(projects=>{
            setProject(projects.find(p=>p._id===id));
        });
    },[]);
    function createTask(){
        fetchJSON(`/api/projects/${id}/tasks`,{method:"POST",body:JSON.stringify({title:taskTitle,description:taskDesc})})
        .then(t=>setProject(p=>{
            p.tasks.push(t); return {...p};
        }));
        setTT(""); setTD("");
    }
    function addMember(){
        fetchJSON(`/api/projects/${id}/members`,{method:"POST",body:JSON.stringify({username:memberName})})
        .then(()=>setMemberName(""));
    }
    // Real-time
    useEffect(()=>{
        const socket = window.io();
        socket.emit("joinProject", id);
        socket.on("taskUpdated", data=>{ if(project){ /* get new task*/ fetchJSON(`/api/tasks/${data.taskId}`).then(task=>{
            setProject(prev => {
                const i = prev.tasks.findIndex(t=>t._id===task._id); if(i>=0) prev.tasks[i]=task;
                return {...prev}; 
            });
        });}})
        socket.on("commentAdded", data=>{ /* get new comments*/}
        return ()=>socket.close();
    },[id,project]);
    return <div className="card">
        <button onClick={onBack}>← Back</button>
        <h2>{project?.name}</h2>
        <div>
            Members: {project?.members?.length} 
            <input placeholder="add member by username" value={memberName} onChange={e=>setMN(e.target.value)}/>
            <button onClick={addMember}>Add Member</button>
        </div>
       
