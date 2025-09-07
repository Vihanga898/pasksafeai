import os
import cv2
import numpy as np
from flask import Flask, request, jsonify, send_file
from flask_cors import CORS
import torch
from ultralytics import YOLO
import cloudinary
from cloudinary.uploader import upload
from PIL import Image, ImageDraw, ImageFont
import time
import logging
from werkzeug.utils import secure_filename
import threading

# Set up logging
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = Flask(__name__)

# Enhanced CORS configuration
CORS(app, resources={
    r"/*": {
        "origins": ["http://localhost:3000", "http://127.0.0.1:3000"],
        "methods": ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
        "allow_headers": ["Content-Type", "Authorization"]
    }
})

# Configuration
UPLOAD_FOLDER = 'uploads'
PROCESSED_FOLDER = os.path.join(os.getcwd(), "InteligentGuardReact", "frames")
ALLOWED_EXTENSIONS = {'mp4', 'avi', 'mov', 'mkv'}
MAX_CONTENT_LENGTH = 100 * 1024 * 1024  # 100MB max file size

app.config['UPLOAD_FOLDER'] = UPLOAD_FOLDER
app.config['MAX_CONTENT_LENGTH'] = MAX_CONTENT_LENGTH

# Create necessary directories
os.makedirs(UPLOAD_FOLDER, exist_ok=True)
os.makedirs(PROCESSED_FOLDER, exist_ok=True)

# Configure Cloudinary
cloudinary.config( 
    cloud_name="dwkqvqvdj", 
    api_key="571814121297629", 
    api_secret="2p33PcMJGIzWLKffQNqUXNxr6Ws"
)

# Global variables for camera control
camera_active = False
camera_thread = None
processed_frames = []
last_frame_url = None
processed_video_url = None
processed_public_id = None
stats = {"total_boxes": 0, "sealed_boxes": 0, "unsealed_boxes": 0}
alerts = []
camera_lock = threading.Lock()

# Load YOLO models once at startup
try:
    yolo_person = YOLO('person.pt')  # for detecting persons
    yolo_box = YOLO('box.pt')  # for detecting boxes
    
    # Use GPU if available
    device = 'cuda' if torch.cuda.is_available() else 'cpu'
    if device == 'cuda':
        yolo_person.model.to(device)
        yolo_box.model.to(device)
        logger.info("Using GPU for inference")
    else:
        logger.info("Using CPU for inference")
        
except Exception as e:
    logger.error(f"Error loading models: {e}")
    raise e

def allowed_file(filename):
    return '.' in filename and \
           filename.rsplit('.', 1)[1].lower() in ALLOWED_EXTENSIONS

def count_person_bounding_boxes(detections):
    # Count only the bounding boxes for persons
    return len(detections[0])

def count_box_bounding_boxes(detections):
    # Count only the bounding boxes for boxes
    return len(detections[1])

def track_bounding_boxes(detections):
    # Implement your tracking logic here
    # This function should return the number of tracked bounding boxes
    # For now, let's return the same count as detected bounding boxes
    return count_person_bounding_boxes(detections)

def alert_function(num_box_boxes, detections):
    # Implement your alert function here
    # Check if any detected box is unsealed
    if num_box_boxes > 0:
        # Get box detection results
        box_detections = detections[1]
        
        # Check if any box is unsealed (you'll need to implement this logic)
        # For now, let's assume we have a way to determine if a box is unsealed
        for detection in box_detections:
            # This is a placeholder - you'll need to implement actual unsealed box detection
            # For example, you might check for specific features or use a separate model
            if is_box_unsealed(detection):
                return True
    return False

def is_box_unsealed(detection):
    # Placeholder function to determine if a box is unsealed
    # You'll need to implement actual logic here based on your detection results
    # This could involve checking for specific features, using a separate classifier, etc.
    return False  # Change this based on your actual implementation

def process_camera_feed():
    global processed_frames, last_frame_url, processed_video_url, processed_public_id, stats, alerts
    
    logger.info("Starting camera processing...")
    
    # Capture video from webcam
    cap = cv2.VideoCapture(0)
    if not cap.isOpened():
        logger.error("Could not open webcam")
        return
    
    try:
        # Get original video properties
        frame_width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
        frame_height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
        frame_rate = int(cap.get(cv2.CAP_PROP_FPS))
        
        logger.info(f"Camera properties: {frame_width}x{frame_height} at {frame_rate}fps")
        
        # Set the processing duration to 30 seconds
        processing_duration = 30  # in seconds
        start_time = time.time()
        
        # Reset global variables
        with camera_lock:
            processed_frames = []
            stats = {"total_boxes": 0, "sealed_boxes": 0, "unsealed_boxes": 0}
            alerts = []
        
        # Process video frames
        frame_count = 0
        
        while camera_active and time.time() - start_time < processing_duration:
            ret, frame = cap.read()
            if not ret:
                logger.warning("Failed to read frame from camera")
                # Try to reopen the camera
                cap.release()
                cap = cv2.VideoCapture(0)
                if not cap.isOpened():
                    logger.error("Could not reopen webcam")
                    break
                time.sleep(0.1)
                continue

            # Perform detection on the frame
            image = np.array(frame)

            # Detect persons
            detections_person = yolo_person.predict(image, save=False, verbose=False)

            # Detect boxes
            detections_box = yolo_box.predict(image, save=False, verbose=False)

            # Combine detections
            detections = [detections_person[0], detections_box[0]]

            num_person_boxes = count_person_bounding_boxes(detections)
            num_box_boxes = count_box_bounding_boxes(detections)

            # Update stats
            with camera_lock:
                stats["total_boxes"] = num_box_boxes
                # For now, we'll assume all boxes are sealed unless unsealed detection is implemented
                stats["sealed_boxes"] = num_box_boxes
                stats["unsealed_boxes"] = 0

            # Trigger alert function if unsealed boxes are detected
            alert_triggered = alert_function(num_box_boxes, detections)
            if alert_triggered:
                with camera_lock:
                    alerts.append(f"Unsealed box detected at {time.strftime('%H:%M:%S')}")
                    stats["unsealed_boxes"] += 1
                    stats["sealed_boxes"] -= 1

            # Track bounding boxes
            num_tracked_boxes = track_bounding_boxes(detections)

            # Plot bounding boxes on the frame for boxes
            res_plotted_box = detections[1].plot()
            frame_with_boxes = np.array(res_plotted_box)

            # Add text annotations to the frame
            image_with_text = Image.fromarray(frame_with_boxes)
            draw = ImageDraw.Draw(image_with_text)

            # Define font size for the main text
            font_size = 30

            # Create ImageFont object with specified font size
            try:
                font = ImageFont.truetype("arial.ttf", font_size)
            except:
                # Fallback to default font if arial is not available
                font = ImageFont.load_default()

            # Text for boxes and tracked persons
            text = f"Boxes: {num_box_boxes}, TRACKED box: {num_tracked_boxes}"
            draw.text((10, 20), text, font=font, fill=(255, 255, 255))

            # Calculate the position for the alert text
            alert_text_position = (70, 20 + font_size + 20)

            # Display an alert if triggered
            if alert_triggered:
                try:
                    alert_font = ImageFont.truetype("arial.ttf", font_size + 20)
                except:
                    alert_font = ImageFont.load_default()
                alert_text = "UNSEALED BOX DETECTED!"
                draw.text(alert_text_position, alert_text, font=alert_font, fill=(0, 0, 255))

            # Convert back to numpy array
            frame_with_boxes = np.array(image_with_text)

            # Resize the frame if needed
            if frame_with_boxes.shape[1] != frame_width or frame_with_boxes.shape[0] != frame_height:
                frame_with_boxes = cv2.resize(frame_with_boxes, (frame_width, frame_height))

            # Append processed frame to list
            with camera_lock:
                processed_frames.append(frame_with_boxes)

            # Save processed frame to the frames folder
            frame_path = os.path.join(PROCESSED_FOLDER, f"frame_{frame_count}.jpg")
            cv2.imwrite(frame_path, frame_with_boxes)

            frame_count += 1
            
            # Add a small delay to prevent overwhelming the system
            time.sleep(0.033)  # ~30 FPS

        logger.info(f"Processed {frame_count} frames")
        
        # Upload last processed frame to Cloudinary
        if frame_count > 0:
            last_frame_path = os.path.join(PROCESSED_FOLDER, f"frame_{frame_count - 1}.jpg")
            try:
                cloudinary_response_frame = upload(last_frame_path, resource_type="image")
                with camera_lock:
                    last_frame_url = cloudinary_response_frame['secure_url']
                logger.info("Last frame uploaded to Cloudinary")
            except Exception as e:
                logger.error(f"Error uploading frame to Cloudinary: {e}")
                with camera_lock:
                    last_frame_url = None
        
        # Save the processed frames as a video file
        if frame_count > 0:
            output_video_path = os.path.join(PROCESSED_FOLDER, "processed_video.mp4")
            out = cv2.VideoWriter(output_video_path, cv2.VideoWriter_fourcc(*'mp4v'), frame_rate, (frame_width, frame_height))
            
            with camera_lock:
                for frame in processed_frames:
                    out.write(frame)
            out.release()

            # Upload video to Cloudinary
            try:
                cloudinary_response = upload(output_video_path, resource_type="video")
                with camera_lock:
                    processed_video_url = cloudinary_response['secure_url']
                    processed_public_id = cloudinary_response['public_id']
                logger.info("Video uploaded to Cloudinary")
            except Exception as e:
                logger.error(f"Error uploading video to Cloudinary: {e}")
                with camera_lock:
                    processed_video_url = None
                    processed_public_id = None
        
        # Clean up processed frames
        for i in range(frame_count):
            frame_path = os.path.join(PROCESSED_FOLDER, f"frame_{i}.jpg")
            if os.path.exists(frame_path):
                os.remove(frame_path)
        
    except Exception as e:
        logger.error(f"Error in camera processing: {e}")
    finally:
        # Release the VideoCapture object
        cap.release()
        logger.info("Camera processing completed")

@app.route('/health', methods=['GET'])
def health_check():
    with camera_lock:
        return jsonify({
            'status': 'healthy', 
            'camera_active': camera_active,
            'server_time': time.time()
        }), 200

@app.route('/upload', methods=['POST'])
def upload_file():
    try:
        if 'file' not in request.files:
            return jsonify({'error': 'No file part'}), 400

        file = request.files['file']

        if file.filename == '':
            return jsonify({'error': 'No selected file'}), 400

        if file and allowed_file(file.filename):
            # Secure filename and save uploaded video
            filename = secure_filename(file.filename)
            video_path = os.path.join(app.config['UPLOAD_FOLDER'], filename)
            file.save(video_path)

            # Process video frames
            processed_video_url, last_frame_url, processed_public_id, message = process_video(video_path)

            # Clean up uploaded file
            if os.path.exists(video_path):
                os.remove(video_path)

            return jsonify({
                'processed_video_url': processed_video_url, 
                'last_frame_url': last_frame_url, 
                'processed_public_id': processed_public_id, 
                'message': message
            }), 200
        else:
            return jsonify({'error': 'Invalid file format. Please upload a video file'}), 400
    except Exception as e:
        logger.error(f"Error in upload endpoint: {e}")
        return jsonify({'error': 'Internal server error'}), 500

@app.route('/webcam/start', methods=['POST'])
def start_webcam():
    global camera_active, camera_thread
    
    with camera_lock:
        if camera_active:
            return jsonify({'error': 'Camera is already active'}), 400
        
        camera_active = True
    
    camera_thread = threading.Thread(target=process_camera_feed)
    camera_thread.daemon = True
    camera_thread.start()
    
    return jsonify({'message': 'Camera started successfully'}), 200

@app.route('/webcam/stop', methods=['POST'])
def stop_webcam():
    global camera_active
    
    with camera_lock:
        if not camera_active:
            return jsonify({'error': 'Camera is not active'}), 400
        
        camera_active = False
    
    # Wait for the camera thread to finish
    if camera_thread and camera_thread.is_alive():
        camera_thread.join(timeout=5.0)
    
    # Return current state
    with camera_lock:
        return jsonify({
            'message': 'Camera stopped successfully',
            'processed_video_url': processed_video_url,
            'last_frame_url': last_frame_url,
            'processed_public_id': processed_public_id,
            'stats': stats,
            'alerts': alerts
        }), 200

@app.route('/webcam/status', methods=['GET'])
def webcam_status():
    with camera_lock:
        return jsonify({
            'camera_active': camera_active,
            'processed_video_url': processed_video_url,
            'last_frame_url': last_frame_url,
            'processed_public_id': processed_public_id,
            'stats': stats,
            'alerts': alerts
        }), 200

def process_video(video_source, processing_duration=None, start_time=None, input_width=None, input_height=None, frame_rate=None):
    try:
        if isinstance(video_source, str):
            # If video source is a file path
            cap = cv2.VideoCapture(video_source)
            video_type = 'file'
            if not cap.isOpened():
                raise ValueError(f"Could not open video file: {video_source}")
        else:
            # If video source is a VideoCapture object (webcam)
            cap = video_source
            video_type = 'webcam'

        if input_width is None or input_height is None or frame_rate is None:
            # Get original video properties
            input_width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
            input_height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
            frame_rate = int(cap.get(cv2.CAP_PROP_FPS))

        # Define output video dimensions
        output_width = input_width
        output_height = input_height

        # Create a list to store processed frames
        processed_frames = []

        # Process video frames and perform detection
        frame_count = 0
        last_frame_url = None  # Initialize last frame URL
        
        while True:
            ret, frame = cap.read()
            if not ret:
                break

            # Perform detection on the frame
            image = np.array(frame)

            # Detect persons and boxes
            detections_person = yolo_person.predict(image, save=False, verbose=False)
            detections_box = yolo_box.predict(image, save=False, verbose=False)

            # Combine detections
            detections = [detections_person[0], detections_box[0]]

            num_person_boxes = count_person_bounding_boxes(detections)
            num_box_boxes = count_box_bounding_boxes(detections)

            # Trigger alert function if unsealed boxes are detected
            alert_triggered = alert_function(num_box_boxes, detections)

            # Track bounding boxes
            num_tracked_boxes = track_bounding_boxes(detections)

            # Plot bounding boxes on the frame for boxes
            res_plotted_box = detections[1].plot()
            frame_with_boxes = np.array(res_plotted_box)

            # Add text annotations to the frame
            image_with_text = Image.fromarray(frame_with_boxes)
            draw = ImageDraw.Draw(image_with_text)

            # Define font size for the main text
            font_size = 30

            # Create ImageFont object with specified font size
            try:
                font = ImageFont.truetype("arial.ttf", font_size)
            except:
                # Fallback to default font if arial is not available
                font = ImageFont.load_default()

            # Text for boxes and tracked persons
            text = f"Boxes: {num_box_boxes}, TRACKED box: {num_tracked_boxes}"
            draw.text((10, 20), text, font=font, fill=(255, 255, 255))

            # Calculate the position for the alert text
            alert_text_position = (70, 20 + font_size + 20)

            # Display an alert if triggered
            if alert_triggered:
                try:
                    alert_font = ImageFont.truetype("arial.ttf", font_size + 20)
                except:
                    alert_font = ImageFont.load_default()
                alert_text = "UNSEALED BOX DETECTED!"
                draw.text(alert_text_position, alert_text, font=alert_font, fill=(0, 0, 255))

            # Convert back to numpy array
            frame_with_boxes = np.array(image_with_text)

            # Resize the frame if needed
            if frame_with_boxes.shape[1] != output_width or frame_with_boxes.shape[0] != output_height:
                frame_with_boxes = cv2.resize(frame_with_boxes, (output_width, output_height))

            # Append processed frame to list
            processed_frames.append(frame_with_boxes)

            # Save processed frame to the frames folder
            frame_path = os.path.join(PROCESSED_FOLDER, f"frame_{frame_count}.jpg")
            cv2.imwrite(frame_path, frame_with_boxes)

            frame_count += 1

            # Check if processing duration exceeded (for webcam)
            if processing_duration and time.time() - start_time > processing_duration:
                break

        # Upload last processed frame to Cloudinary
        if frame_count > 0:
            last_frame_path = os.path.join(PROCESSED_FOLDER, f"frame_{frame_count - 1}.jpg")
            cloudinary_response_frame = upload(last_frame_path, resource_type="image")
            last_frame_url = cloudinary_response_frame['secure_url']
        
        # Release the VideoCapture object if it's a file
        if video_type == 'file':
            cap.release()

        # Save the processed frames as a video file
        output_video_path = os.path.join(PROCESSED_FOLDER, "processed_video.mp4")
        out = cv2.VideoWriter(output_video_path, cv2.VideoWriter_fourcc(*'mp4v'), frame_rate, (output_width, output_height))
        
        for frame in processed_frames:
            out.write(frame)
        out.release()

        # Upload video to Cloudinary
        cloudinary_response = upload(output_video_path, resource_type="video")

        # Get URL for the processed video from Cloudinary response
        processed_video_url = cloudinary_response['secure_url']
        processed_public_id = cloudinary_response['public_id']
        
        # Clean up processed frames
        for i in range(frame_count):
            frame_path = os.path.join(PROCESSED_FOLDER, f"frame_{i}.jpg")
            if os.path.exists(frame_path):
                os.remove(frame_path)
                
        return processed_video_url, last_frame_url, processed_public_id, 'Video processed successfully'
    
    except Exception as e:
        logger.error(f"Error processing video: {e}")
        # Clean up on error
        if 'cap' in locals() and video_type == 'file':
            cap.release()
        raise e

@app.route('/video')
def get_video():
    try:
        video_path = os.path.join(PROCESSED_FOLDER, "processed_video.mp4")
        if not os.path.exists(video_path):
            return jsonify({'error': 'Video not found'}), 404
        return send_file(video_path, mimetype='video/mp4', as_attachment=True)
    except Exception as e:
        logger.error(f"Error serving video: {e}")
        return jsonify({'error': 'Internal server error'}), 500

@app.errorhandler(413)
def too_large(e):
    return jsonify({'error': 'File too large. Maximum size is 100MB.'}), 413

if __name__ == '__main__':
    app.run(debug=True, host='0.0.0.0', port=5000, threaded=True)