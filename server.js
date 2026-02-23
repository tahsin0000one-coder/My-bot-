import express from "express";
import cors from "cors";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import Stripe from "stripe";
import fetch from "node-fetch";
import dotenv from "dotenv";

dotenv.config();
const app = express();
app.use(cors());
app.use(express.json());

// ================= CONFIG =================
const PORT = process.env.PORT || 5000;
const JWT_SECRET = process.env.JWT_SECRET || "supersecretkey";
const MONGO_URI = process.env.MONGO_URI || "your_mongo_uri";
const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY || "your_openrouter_key";
const HF_API_KEY = process.env.HF_API_KEY || "your_hf_key";
const STRIPE_SECRET = process.env.STRIPE_SECRET || "your_stripe_secret";
const STRIPE_PRICE_ID = process.env.STRIPE_PRICE_ID || "price_123";
const FRONTEND_URL = process.env.FRONTEND_URL || "http://localhost:5000";

// ================= DATABASE =================
mongoose.connect(MONGO_URI);
const stripe = new Stripe(STRIPE_SECRET);

const UserSchema = new mongoose.Schema({
  email: String,
  password: String,
  plan: { type: String, default: "free" },
  usage: { type: Number, default: 0 },
  history: [{ role: String, content: String }]
});
const User = mongoose.model("User", UserSchema);

// ================= AUTH =================
function auth(req,res,next){
  const token=req.headers.authorization;
  if(!token) return res.status(401).json({error:"Login required"});
  try{
    req.user=jwt.verify(token,JWT_SECRET);
    next();
  }catch{
    res.status(401).json({error:"Invalid token"});
  }
}

// ================= REGISTER =================
app.post("/register", async (req,res)=>{
  const hash = await bcrypt.hash(req.body.password,10);
  await User.create({email:req.body.email,password:hash});
  res.json({message:"Registered"});
});

// ================= LOGIN =================
app.post("/login", async (req,res)=>{
  const user = await User.findOne({email:req.body.email});
  if(!user) return res.status(400).json({error:"No user"});
  const match = await bcrypt.compare(req.body.password,user.password);
  if(!match) return res.status(400).json({error:"Wrong password"});
  const token = jwt.sign({id:user._id},JWT_SECRET);
  res.json({token});
});

// ================= UPDATE ACCOUNT =================
app.post("/update-account",auth,async(req,res)=>{
  const user=await User.findById(req.user.id);
  if(req.body.newPassword)
    user.password=await bcrypt.hash(req.body.newPassword,10);
  await user.save();
  res.json({message:"Updated"});
});

// ================= CHAT =================
app.post("/chat",auth,async(req,res)=>{
  const user=await User.findById(req.user.id);
  if(user.plan==="free" && user.usage>=20)
    return res.status(403).json({error:"Upgrade to Pro"});
  user.history.push({role:"user",content:req.body.message});
  const response=await fetch("https://openrouter.ai/api/v1/chat/completions",{
    method:"POST",
    headers:{
      "Authorization":`Bearer ${OPENROUTER_API_KEY}`,
      "Content-Type":"application/json"
    },
    body:JSON.stringify({model:"openai/gpt-4o-mini",messages:user.history})
  });
  const data=await response.json();
  user.history.push({role:"assistant",content:data.choices[0].message.content});
  user.usage++;
  await user.save();
  res.json(data);
});

// ================= IMAGE =================
app.post("/image",auth,async(req,res)=>{
  const response=await fetch("https://api-inference.huggingface.co/models/stabilityai/stable-diffusion-2",{
    method:"POST",
    headers:{
      "Authorization":`Bearer ${HF_API_KEY}`,
      "Content-Type":"application/json"
    },
    body:JSON.stringify({inputs:req.body.prompt})
  });
  const buffer=await response.arrayBuffer();
  res.set("Content-Type","image/png");
  res.send(Buffer.from(buffer));
});

// ================= VIDEO =================
app.post("/video",auth,async(req,res)=>{
  const response=await fetch("https://api-inference.huggingface.co/models/damo-vilab/text-to-video-ms-1.7b",{
    method:"POST",
    headers:{
      "Authorization":`Bearer ${HF_API_KEY}`,
      "Content-Type":"application/json"
    },
    body:JSON.stringify({inputs:req.body.prompt})
  });
  const buffer=await response.arrayBuffer();
  res.set("Content-Type","video/mp4");
  res.send(Buffer.from(buffer));
});

// ================= STRIPE =================
app.post("/create-checkout-session",auth,async(req,res)=>{
  const session=await stripe.checkout.sessions.create({
    payment_method_types:["card"],
    mode:"subscription",
    line_items:[{price:STRIPE_PRICE_ID,quantity:1}],
    success_url:FRONTEND_URL,
    cancel_url:FRONTEND_URL
  });
  res.json({url:session.url});
});

// ================= FRONTEND =================
app.get("/",(req,res)=>{
  res.send(`
<!DOCTYPE html>
<html>
<head>
  <title>AI Ultimate SaaS</title>
  <style>
body{font-family:sans-serif;background:#1e293b;color:white;margin:0;padding:0;}
#container{max-width:800px;margin:20px auto;padding:20px;background:#0f172a;border-radius:10px;}
input,button{padding:10px;margin:5px 0;border-radius:5px;border:none;font-size:16px;}
button{cursor:pointer;background:#2563eb;color:white;}
#chatBox{margin-top:20px;min-height:300px;border:1px solid #2563eb;padding:10px;border-radius:10px;overflow-y:auto;}
.msg{margin:5px 0;padding:8px;border-radius:8px;}
.user{background:#2563eb;text-align:right;}
.ai{background:#1f2937;text-align:left;}
img, video{margin-top:10px;border-radius:8px;}
  </style>
</head>
<body>
<div id="container">
  <h2>AI Ultimate SaaS</h2>
  <input id="email" placeholder="Email"><br>
  <input id="password" placeholder="Password" type="password"><br>
  <button onclick="register()">Register</button>
  <button onclick="login()">Login</button>
  <button onclick="updateAccount()">Update Account</button>
  <button onclick="logout()">Logout</button>
  <hr>
  <input id="input" placeholder="Type your message"><br>
  <button onclick="sendChat()">Chat</button>
  <button onclick="generateImage()">Generate Image</button>
  <button onclick="generateVideo()">Generate Video</button>
  <button onclick="voiceInput()">🎤 Voice</button>
  <button onclick="stripeCheckout()">Upgrade Plan</button>
  <div id="chatBox"></div>
</div>
<script>
let token = localStorage.getItem("token");
function addMessage(text,type){
  const chatBox=document.getElementById("chatBox");
  const div=document.createElement("div");
  div.className="msg "+type;
  div.innerText=text;
  chatBox.appendChild(div);
  chatBox.scrollTop=chatBox.scrollHeight;
}
async function register(){
  const email=document.getElementById("email").value;
  const password=document.getElementById("password").value;
  await fetch("/register",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email,password})});
  alert("Registered!");
}
async function login(){
  const email=document.getElementById("email").value;
  const password=document.getElementById("password").value;
  const res=await fetch("/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email,password})});
  const data=await res.json();
  token=data.token;
  localStorage.setItem("token",token);
  alert("Logged in!");
}
async function updateAccount(){
  const newPassword=prompt("New Password (optional)");
  await fetch("/update-account",{method:"POST",headers:{"Content-Type":"application/json","Authorization":token},body:JSON.stringify({newPassword})});
  alert("Account updated!");
}
function logout(){localStorage.removeItem("token");token=null;alert("Logged out!");}
async function sendChat(){
  const input=document.getElementById("input").value;
  addMessage(input,"user");
  const res=await fetch("/chat",{method:"POST",headers:{"Content-Type":"application/json","Authorization":token},body:JSON.stringify({message:input})});
  const data=await res.json();
  addMessage(data.choices[0].message.content,"ai");
}
async function generateImage(){
  const prompt=document.getElementById("input").value;
  const res=await fetch("/image",{method:"POST",headers:{"Content-Type":"application/json","Authorization":token},body:JSON.stringify({prompt})});
  const blob=await res.blob();
  const url=URL.createObjectURL(blob);
  const img=document.createElement("img");
  img.src=url;img.width=300;
  document.getElementById("chatBox").appendChild(img);
}
async function generateVideo(){
  const prompt=document.getElementById("input").value;
  const res=await fetch("/video",{method:"POST",headers:{"Content-Type":"application/json","Authorization":token},body:JSON.stringify({prompt})});
  const blob=await res.blob();
  const url=URL.createObjectURL(blob);
  const video=document.createElement("video");
  video.src=url;video.controls=true;video.width=300;
  document.getElementById("chatBox").appendChild(video);
}
function voiceInput(){
  const recognition=new (window.SpeechRecognition||window.webkitSpeechRecognition)();
  recognition.onresult=e=>{document.getElementById("input").value=e.results[0][0].transcript;};
  recognition.start();
}
async function stripeCheckout(){
  const res=await fetch("/create-checkout-session",{method:"POST",headers:{"Content-Type":"application/json","Authorization":token}});
  const data=await res.json();
  window.location.href=data.url;
}
</script>
</body>
</html>
  `);
});

// ================= START SERVER =================
app.listen(PORT,()=>console.log(`Server running on http://localhost:${PORT}`));
