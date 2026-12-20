#!/bin/bash

# Cinefile Development Workflow Script
# This script rebuilds the Docker container and tests changes via browser preview

set -e  # Exit on any error

echo "🎬 Cinefile Development Workflow Started"
echo "======================================"

run_quiet() {
    local description="$1"
    shift
    local log_file status
    log_file=$(mktemp "/tmp/cinefile-verify.XXXXXX.log")

    set +e
    "$@" >"$log_file" 2>&1
    status=$?
    set -e

    if [ "$status" -eq 0 ]; then
        rm -f "$log_file"
        return 0
    fi

    echo "❌ $description failed (exit $status)"
    echo "   Full log: $log_file"
    echo "--- Last 120 log lines ---"
    tail -n 120 "$log_file" || true
    echo "--- End log tail ---"
    exit "$status"
}

# Function to check if Docker is running
check_docker() {
    if ! docker info > /dev/null 2>&1; then
        echo "❌ Docker is not running. Please start Docker first."
        exit 1
    fi
    echo "✅ Docker is running"
}

# Function to verify Electron desktop compatibility before rebuilding Docker
verify_electron() {
    echo "🖥️  Checking Electron desktop compatibility..."

    # 1. Verify every TypeScript migration has a matching .js migration (required by electron-builder & runtime Knex)
    for ts_mig in server/migrations/*.ts; do
        [ -e "$ts_mig" ] || continue
        js_mig="${ts_mig%.ts}.js"
        if [ ! -f "$js_mig" ]; then
            echo "❌ Missing runtime JS migration for Electron/Docker: $js_mig"
            exit 1
        fi
    done
    echo "✅ All database migrations have matching .js files for Electron packaging"

    # 2. Compile client, server, and electron TypeScript targets
    if [ -d "node_modules" ] && [ -d "client/node_modules" ] && [ -d "server/node_modules" ]; then
        run_quiet "Electron, client, and server builds" npm run build:all
        echo "✅ Electron, client, and server builds succeeded"
    else
        echo "⚠️  Local node_modules missing; skipping host npm run build:all"
    fi
}

# Function to stop and remove existing container
stop_container() {
    echo "🛑 Stopping existing container..."
    docker compose down 2>/dev/null || true
    docker compose rm -f 2>/dev/null || true
    echo "✅ Container stopped and removed"
}

# Function to rebuild the Docker image
rebuild_image() {
    echo "🔨 Rebuilding Docker image..."
    run_quiet "Docker image rebuild" docker compose build --no-cache
    echo "✅ Docker image rebuilt"
}

# Function to start the container
start_container() {
    echo "🚀 Starting container..."
    run_quiet "Docker container startup" docker compose up -d
    echo "✅ Container started"
}

# Function to wait for container health
wait_for_health() {
    echo "⏳ Waiting for container to be healthy..."
    
    # Wait up to 60 seconds for health check
    for i in {1..12}; do
        sleep 5
        if docker compose ps | grep -q "healthy\|Up"; then
            echo "✅ Container is healthy"
            return 0
        fi
        echo "⏳ Waiting... ($i/12)"
    done
    
    echo "❌ Container failed to become healthy"
    echo "--- Last 120 container log lines ---"
    docker compose logs --tail=120 cinefile
    exit 1
}

# Function to verify services
verify_services() {
    echo "🔍 Verifying services..."
    
    # Check read-only service (port 3005 - mapped from container 3000)
    if curl -f -s http://localhost:3005/api/health > /dev/null; then
        echo "✅ Read-only service (port 3005) is accessible"
    else
        echo "❌ Read-only service (port 3005) is not accessible"
        exit 1
    fi
    
    # Check admin service (port 3001)
    if curl -f -s http://localhost:3001/api/health > /dev/null; then
        echo "✅ Admin service (port 3001) is accessible"
    else
        echo "❌ Admin service (port 3001) is not accessible"
        exit 1
    fi
}

# Function to show access URLs
show_urls() {
    echo ""
    echo "🌐 Services are ready!"
    echo "======================"
    echo "Public Interface: http://localhost:3005"
    echo "Admin Interface:  http://localhost:3001"
    echo ""
}

# Function to show troubleshooting info
show_troubleshooting() {
    echo "🔧 Troubleshooting Commands:"
    echo "============================"
    echo "Check container logs: docker compose logs cinefile"
    echo "Check container status: docker compose ps"
    echo "Stop container: docker compose down"
    echo "Restart container: docker compose restart"
    echo ""
}

# Main execution
main() {
    check_docker
    verify_electron
    stop_container
    rebuild_image
    start_container
    wait_for_health
    verify_services
    show_urls
    show_troubleshooting
    
    echo "🎉 Cinefile development workflow completed successfully!"
}

# Run main function
main "$@"
