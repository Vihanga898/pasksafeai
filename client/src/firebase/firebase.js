// Import the functions you need from the Firebase SDKs
import { initializeApp } from "firebase/app";
import { getAnalytics } from "firebase/analytics";
import { getAuth } from "firebase/auth"; // Import the getAuth function for authentication

// Your web app's Firebase configuration
const firebaseConfig = {
  apiKey: "AIzaSyD380FNtx8zgK545p6JY9kc3gRMLRgl2uM",
  authDomain: "pack-safe-ai.firebaseapp.com",
  projectId: "pack-safe-ai",
  storageBucket: "pack-safe-ai.firebasestorage.app",
  messagingSenderId: "705699687122",
  appId: "1:705699687122:web:5c93a7c25be22a097a5b0b",
  measurementId: "G-RDZF1EM02C"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
const analytics = getAnalytics(app);
const auth = getAuth(app); // Initialize the auth object for authentication

export default auth; // Export the auth object for other modules to import
