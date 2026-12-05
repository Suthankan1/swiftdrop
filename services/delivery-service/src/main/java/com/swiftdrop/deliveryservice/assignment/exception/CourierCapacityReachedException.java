package com.swiftdrop.deliveryservice.assignment.exception;

/**
 * Thrown when assigning or reassigning a parcel would cause a courier to exceed
 * the configured active assignment capacity. Maps to HTTP 409 Conflict.
 */
public class CourierCapacityReachedException extends AssignmentConflictException {

    public CourierCapacityReachedException(String message) {
        super(message);
    }
}
