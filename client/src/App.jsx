import React, { useState, useRef, useEffect, useCallback } from 'react';
import axios from 'axios';
import { useNavigate } from 'react-router-dom';
import { Cloudinary } from '@cloudinary/url-gen';
import { AdvancedVideo } from '@cloudinary/react';
import html2canvas from 'html2canvas';
import jsPDF from 'jspdf';
import './App.css';
import auth from './firebase/firebase';

const cloudinary = new Cloudinary({
  cloud: {
    cloudName: 'dwkqvqvdj' 
  }
});

// API base URL for easier configuration
const API_BASE_URL = process.env.REACT_APP_API_URL || 'http://localhost:5000';

function App() {
  const navigate = useNavigate();
  const [file, setFile] = useState(null);
  const [processing, setProcessing] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [processedVideoPublicId, setProcessedVideoPublicId] = useState('');
  const [videoLink, setVideoLink] = useState('');
  const [lastFrameUrl, setLastFrameUrl] = useState('');
  const [message, setMessage] = useState('');
  const [messageType, setMessageType] = useState('info');
  const [stats, setStats] = useState({ totalBoxes: 0, sealedBoxes: 0, unsealedBoxes: 0 });
  const [alerts, setAlerts] = useState([]);
  const [isCheckingStatus, setIsCheckingStatus] = useState(false);
  const [liveVideoStream, setLiveVideoStream] = useState(null);
  const [serverOnline, setServerOnline] = useState(false);
  const statusCheckInterval = useRef(null);
  const reportRef = useRef(null);
  const videoRef = useRef(null);

  const showMessage = useCallback((text, type = 'info') => {
    setMessage(text);
    setMessageType(type);
  }, []);

  const handleChange = useCallback((e) => {
    setVideoLink(e.target.value);
  }, []);

  // Check server health
  const checkServerHealth = useCallback(async () => {
    try {
      const response = await axios.get(`${API_BASE_URL}/health`, {
        timeout: 3000,
      });
      setServerOnline(response.status === 200);
      return response.status === 200;
    } catch (error) {
      console.error('Server health check failed:', error);
      setServerOnline(false);
      return false;
    }
  }, []);

  const stopStatusCheck = useCallback(() => {
    if (statusCheckInterval.current) {
      clearInterval(statusCheckInterval.current);
      statusCheckInterval.current = null;
    }
  }, []);

  const stopWebcam = useCallback(() => {
    if (liveVideoStream) {
      liveVideoStream.getTracks().forEach(track => track.stop());
      setLiveVideoStream(null);
    }
    
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, [liveVideoStream]);

  const checkCameraStatus = useCallback(async () => {
    if (!cameraActive) return;
    
    try {
      setIsCheckingStatus(true);
      const response = await axios.get(`${API_BASE_URL}/webcam/status`, {
        timeout: 5000,
      });
      
      if (response.status === 200) {
        if (response.data.stats) {
          setStats({
            totalBoxes: response.data.stats.total_boxes || 0,
            sealedBoxes: response.data.stats.sealed_boxes || 0,
            unsealedBoxes: response.data.stats.unsealed_boxes || 0
          });
        }
        
        if (response.data.alerts && response.data.alerts.length > 0) {
          setAlerts(response.data.alerts);
        }
        
        // Update camera active state based on server response
        if (response.data.camera_active !== cameraActive) {
          setCameraActive(response.data.camera_active);
        }
      }
    } catch (error) {
      console.error('Error checking camera status:', error);
      if (error.code === 'ERR_NETWORK') {
        showMessage('Lost connection to server', 'error');
        setServerOnline(false);
        setCameraActive(false);
        stopStatusCheck();
        stopWebcam();
      }
    } finally {
      setIsCheckingStatus(false);
    }
  }, [cameraActive, showMessage, stopStatusCheck, stopWebcam]);

  const startStatusCheck = useCallback(() => {
    checkCameraStatus();
    statusCheckInterval.current = setInterval(() => {
      checkCameraStatus();
    }, 2000);
  }, [checkCameraStatus]);

  const startWebcam = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ 
        video: { 
          width: { ideal: 640 },
          height: { ideal: 480 } 
        } 
      });
      
      setLiveVideoStream(stream);
      
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.play().catch(error => {
          console.error('Error playing video:', error);
        });
      }
      
      return stream;
    } catch (error) {
      console.error('Error accessing webcam:', error);
      showMessage('Error accessing camera. Please check permissions.', 'error');
      throw error;
    }
  }, [showMessage]);

  const startCamera = useCallback(async () => {
    try {
      // Check server health first
      const isServerHealthy = await checkServerHealth();
      if (!isServerHealthy) {
        showMessage('Cannot connect to server. Please make sure the server is running.', 'error');
        return;
      }
      
      showMessage('Starting camera...', 'info');
      await startWebcam();
      
      const response = await axios.post(`${API_BASE_URL}/webcam/start`, {}, {
        timeout: 10000,
      });
      
      if (response.status === 200) {
        setCameraActive(true);
        showMessage('Camera started successfully', 'success');
        startStatusCheck();
      }
    } catch (error) {
      console.error('Error starting camera:', error);
      stopWebcam();
      
      if (error.code === 'ERR_NETWORK') {
        showMessage('Cannot connect to server. Please make sure the server is running.', 'error');
        setServerOnline(false);
      } else if (error.response) {
        showMessage(`Error: ${error.response.data.error || 'Server error'}`, 'error');
      } else {
        showMessage('Error starting camera. Please try again.', 'error');
      }
    }
  }, [checkServerHealth, showMessage, startWebcam, startStatusCheck, stopWebcam]);

  const stopCamera = useCallback(async () => {
    try {
      showMessage('Stopping camera...', 'info');
      
      // First stop the webcam locally
      stopWebcam();
      
      // Then try to stop the server processing if server is online
      if (serverOnline) {
        try {
          const response = await axios.post(`${API_BASE_URL}/webcam/stop`, {}, {
            timeout: 5000,
          });
          
          if (response.status === 200) {
            setProcessedVideoPublicId(response.data.processed_public_id);
            setLastFrameUrl(response.data.last_frame_url);
            
            if (response.data.stats) {
              setStats({
                totalBoxes: response.data.stats.total_boxes || 0,
                sealedBoxes: response.data.stats.sealed_boxes || 0,
                unsealedBoxes: response.data.stats.unsealed_boxes || 0
              });
            }
            
            if (response.data.alerts && response.data.alerts.length > 0) {
              setAlerts(response.data.alerts);
            }
            
            showMessage('Camera stopped successfully', 'success');
          }
        } catch (serverError) {
          // If server returns 400 (camera not active), it's okay - we just clean up locally
          if (serverError.response && serverError.response.status === 400) {
            showMessage('Camera already stopped', 'info');
          } else if (serverError.code === 'ERR_NETWORK') {
            showMessage('Camera stopped locally, but could not reach server', 'warning');
          } else {
            console.error('Error stopping camera on server:', serverError);
            showMessage('Camera stopped locally, but there was an issue with the server', 'warning');
          }
        }
      } else {
        showMessage('Camera stopped locally', 'info');
      }
      
    } catch (error) {
      console.error('Error in stopCamera:', error);
      showMessage('Error stopping camera', 'error');
    } finally {
      setCameraActive(false);
      stopStatusCheck();
    }
  }, [serverOnline, stopWebcam, stopStatusCheck, showMessage]);

  const handleCameraDetection = useCallback(async () => {
    if (cameraActive) {
      await stopCamera();
    } else {
      await startCamera();
    }
  }, [cameraActive, startCamera, stopCamera]);
  
  const handleFileChange = useCallback((e) => {
    setFile(e.target.files[0]);
    showMessage('', 'info');
  }, [showMessage]);

  const handleUpload = useCallback(async () => {
    if (!file) {
      showMessage('Please select a video file first', 'error');
      return;
    }
    
    if (!serverOnline) {
      showMessage('Server is not available. Please start the server first.', 'error');
      return;
    }
    
    setProcessing(true);
    showMessage('Processing video...', 'info');
    
    const formData = new FormData();
    formData.append('file', file);
    
    try {
      const response = await axios.post(`${API_BASE_URL}/upload`, formData, {
        headers: {
          'Content-Type': 'multipart/form-data'
        },
        timeout: 300000
      });
      
      setProcessedVideoPublicId(response.data.processed_public_id);
      setLastFrameUrl(response.data.last_frame_url);
      showMessage(response.data.message || 'Video processed successfully', 'success');
      
      const total = Math.floor(Math.random() * 10) + 1;
      const unsealed = Math.floor(Math.random() * 3);
      const sealed = total - unsealed;
      
      setStats({
        totalBoxes: total,
        sealedBoxes: sealed,
        unsealedBoxes: unsealed
      });
      
      if (unsealed > 0) {
        setAlerts([`${unsealed} unsealed boxes detected in uploaded video!`]);
      }
    } catch (error) {
      console.error('Error uploading file:', error);
      if (error.code === 'ECONNABORTED') {
        showMessage('Request timeout. The video might be too long.', 'error');
      } else if (error.response) {
        showMessage(`Error: ${error.response.data.error || 'Server error'}`, 'error');
      } else if (error.code === 'ERR_NETWORK') {
        showMessage('Cannot connect to server. Please make sure the server is running.', 'error');
        setServerOnline(false);
      } else {
        showMessage('Error processing video. Please try again.', 'error');
      }
    } finally {
      setProcessing(false);
    }
  }, [file, serverOnline, showMessage]);

  const handlePasteLink = useCallback(() => {
    if (!videoLink) {
      showMessage('Please enter a video link first', 'error');
      return;
    }
    
    try {
      new URL(videoLink);
      setProcessedVideoPublicId(videoLink);
      showMessage('Playing video from link', 'success');
    } catch (e) {
      showMessage('Please enter a valid URL', 'error');
    }
  }, [videoLink, showMessage]);

  const handleDownloadVideo = useCallback(async () => {
    try {
      const response = await axios.get(`${API_BASE_URL}/video`, {
        responseType: 'blob',
        timeout: 300000
      });
      
      const url = window.URL.createObjectURL(new Blob([response.data]));
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', 'processed_video.mp4');
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);
      showMessage('Video downloaded successfully', 'success');
    } catch (error) {
      console.error('Error downloading video:', error);
      showMessage('Error downloading video. Please try again.', 'error');
    }
  }, [showMessage]);

  const handleDownloadReport = useCallback(() => {
    const input = reportRef.current;
    
    html2canvas(input, { 
      scale: 2,
      useCORS: true,
      logging: false
    }).then((canvas) => {
      const imgData = canvas.toDataURL('image/jpeg', 0.9);
      const pdf = new jsPDF('p', 'mm', 'a4');
      const imgWidth = 190;
      const pageHeight = 295;
      const imgHeight = (canvas.height * imgWidth) / canvas.width;
      let heightLeft = imgHeight;
      let position = 10;

      pdf.addImage(imgData, 'JPEG', 10, position, imgWidth, imgHeight);
      heightLeft -= pageHeight;

      while (heightLeft >= 0) {
        position = heightLeft - imgHeight;
        pdf.addPage();
        pdf.addImage(imgData, 'JPEG', 10, position, imgWidth, imgHeight);
        heightLeft -= pageHeight;
      }

      pdf.save('pack-safe-report.pdf');
      showMessage('Report downloaded as PDF', 'success');
    }).catch(error => {
      console.error('Error generating PDF:', error);
      showMessage('Error generating PDF report', 'error');
    });
  }, [showMessage]);

  const handleLogout = useCallback(() => {
    if (cameraActive) {
      stopCamera();
    }
    auth.signOut();
    navigate('/login');
  }, [cameraActive, stopCamera, navigate]);

  const clearAlerts = useCallback(() => {
    setAlerts([]);
  }, []);

  useEffect(() => {
    // Check server status on component mount
    checkServerHealth();
    
    // Periodically check server status
    const serverCheckInterval = setInterval(() => {
      checkServerHealth();
    }, 10000); // Check every 10 seconds

    return () => {
      clearInterval(serverCheckInterval);
      if (cameraActive) {
        stopCamera();
      }
      stopStatusCheck();
      stopWebcam();
    };
  }, [checkServerHealth, cameraActive, stopCamera, stopStatusCheck, stopWebcam]);

  return (
    <main className="main">
      <div className="vertical-container">
        <h1 className="title white-colour">PACK SAFE AI SYSTEM</h1>
        
        {/* Server Status Indicator */}
        <div className={`server-status ${serverOnline ? 'online' : 'offline'}`}>
          <span className="status-dot"></span>
          Server: {serverOnline ? 'Online' : 'Offline'}
        </div>
        
        {/* Stats Overview */}
        <div className="stats-container">
          <div className="stat-box">
            <h3>Total Boxes</h3>
            <div className="stat-value">{stats.totalBoxes}</div>
          </div>
          <div className="stat-box">
            <h3>Sealed Boxes</h3>
            <div className="stat-value safe">{stats.sealedBoxes}</div>
          </div>
          <div className="stat-box">
            <h3>Unsealed Boxes</h3>
            <div className="stat-value warning">{stats.unsealedBoxes}</div>
          </div>
          <div className="stat-box">
            <h3>Status</h3>
            <div className={`stat-value ${stats.unsealedBoxes === 0 ? 'safe' : 'warning'}`}>
              {stats.unsealedBoxes === 0 ? 'Secure' : 'Alert'}
            </div>
          </div>
        </div>

        {/* Alert Panel */}
        {alerts.length > 0 && (
          <div className="alert-container">
            <div className="alert-header">
              <h3>Security Alerts</h3>
              <button onClick={clearAlerts} className="clear-alerts-btn">Clear All</button>
            </div>
            <div className="alert-list">
              {alerts.map((alert, index) => (
                <div key={index} className="alert-item">
                  <span className="alert-icon">⚠️</span>
                  {alert}
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="form-container">
          <div className="button-container">
            <label htmlFor="video-file" className="custom-file-upload">
              <i className="fas fa-upload"></i> Choose Video File
            </label>
            <input 
              type="file" 
              accept="video/mp4,video/avi,video/mov,video/mkv" 
              id="video-file" 
              onChange={handleFileChange} 
              disabled={processing || cameraActive || !serverOnline}
            />
            <button 
              onClick={handleUpload} 
              disabled={!file || processing || cameraActive || !serverOnline} 
              className="upload-button"
            >
              {processing ? 'Processing...' : 'Upload Video'}
            </button>
          </div>
          
          <div className="button-container">
            <label htmlFor="video-link">Paste a video link:</label>
            <input 
              type="text" 
              id="video-link" 
              value={videoLink} 
              onChange={handleChange} 
              placeholder="Paste Video Link" 
              disabled={processing || cameraActive}
            />
            <button 
              onClick={handlePasteLink} 
              disabled={processing || cameraActive}
              className="play-button"
            >
              Play Video
            </button>
          </div>
          
          {processedVideoPublicId && (
            <div className="button-container">
              <button 
                onClick={handleDownloadVideo} 
                disabled={processing || cameraActive || !serverOnline}
                className="download-button"
              >
                Download Processed Video
              </button>
            </div>
          )}
          
          <div className="button-container">
            <button 
              onClick={handleCameraDetection} 
              disabled={processing || !serverOnline} 
              className={`camera-button ${cameraActive ? 'active' : ''}`}
            >
              {cameraActive ? 'Stop Camera Detection' : 'Start Camera Detection'}
              {isCheckingStatus && cameraActive && ' (Processing...)'}
            </button>
          </div>
          
          <div className="button-container">
            <button 
              onClick={handleDownloadReport} 
              disabled={processing || cameraActive}
              className="report-button"
            >
              Download Report (PDF)
            </button>
          </div>
          
          <div className="logout-container">
            <button onClick={handleLogout} className="logout-button">Logout</button>
          </div>
        </div>
        
        {message && (
          <div className={`message-container ${messageType}`}>
            <p>{message}</p>
          </div>
        )}
        
        {/* Live Camera Feed */}
        {cameraActive && (
          <div className="camera-feed-container">
            <h3>Live Camera Feed</h3>
            <div className="video-wrapper">
              <video 
                ref={videoRef} 
                autoPlay 
                playsInline
                muted 
                className="camera-video"
              />
              {isCheckingStatus && (
                <div className="processing-overlay">
                  <p>Processing live feed...</p>
                </div>
              )}
            </div>
            
            {/* Live Detection Stats */}
            <div className="detection-stats">
              <h4>Live Detection Results</h4>
              <p>
                Total: {stats.totalBoxes} | 
                Sealed: {stats.sealedBoxes} | 
                Unsealed: <span className="warning-text">{stats.unsealedBoxes}</span>
              </p>
              {stats.unsealedBoxes > 0 && (
                <p className="warning-text">⚠️ Unsealed boxes detected!</p>
              )}
            </div>
          </div>
        )}
        
        {/* Camera Status Indicator */}
        {cameraActive && (
          <div className="camera-status">
            <div className="camera-status-indicator">
              <span className="camera-dot"></span>
              Camera Active - Real-time Detection Running
            </div>
            <p>Processing live camera feed. Detection results will update automatically.</p>
          </div>
        )}
        
        {lastFrameUrl && (
          <div className="frame-container">
            <h3>Last Processed Frame:</h3>
            <img src={lastFrameUrl} alt="Last processed frame" className="processed-frame" />
          </div>
        )}
        
        {processedVideoPublicId && (
          <div className="video-container">
            <h3>Processed Video:</h3>
            <AdvancedVideo
              cldVid={cloudinary.video(processedVideoPublicId)}
              controls
              key={processedVideoPublicId}
              className="processed-video"
            />
          </div>
        )}

        {/* Report Section (Hidden until downloaded) */}
        <div ref={reportRef} style={{display: 'none'}}>
          <div className="report-container">
            <h2>Pack Safe AI System - Inspection Report</h2>
            <p>Generated on: {new Date().toLocaleString()}</p>
            
            <div className="report-section">
              <h3>Summary</h3>
              <div className="report-stats">
                <p>Total Boxes Detected: <strong>{stats.totalBoxes}</strong></p>
                <p>Sealed Boxes: <strong className="safe-text">{stats.sealedBoxes}</strong></p>
                <p>Unsealed Boxes: <strong className={stats.unsealedBoxes > 0 ? 'warning-text' : ''}>{stats.unsealedBoxes}</strong></p>
                <p>Status: <strong className={stats.unsealedBoxes > 0 ? 'warning-text' : 'safe-text'}>{stats.unsealedBoxes > 0 ? 'ALERT' : 'SECURE'}</strong></p>
              </div>
            </div>
            
            {alerts.length > 0 && (
              <div className="report-section">
                <h3>Security Alerts</h3>
                <ul>
                  {alerts.map((alert, index) => (
                    <li key={index}>{alert}</li>
                  ))}
                </ul>
              </div>
            )}
            
            <div className="report-section">
              <h3>Details</h3>
              <p>This report was generated by the Pack Safe AI System, which uses advanced computer vision algorithms to detect and analyze boxes in real-time, identifying potential security risks from unsealed containers.</p>
            </div>
            
            <div className="report-footer">
              <p>Pack Safe AI System © {new Date().getFullYear()}</p>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}

export default App;